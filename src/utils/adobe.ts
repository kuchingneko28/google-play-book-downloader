import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError, CancelledError } from '../ui/errors';
import { expandHome } from './paths';

function binaryNames(name: string): string[] {
  return process.platform === 'win32' ? [`${name}.exe`, name] : [name];
}

function isExecutable(candidate: string): boolean {
  try {
    if (!fs.statSync(candidate).isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Source checkouts only trust a libgourou folder inside this project. */
function sourceLibgourouDir(): string | null {
  try {
    const root = process.cwd();
    const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8')) as {
      name?: string;
    };
    return packageJson.name === 'google-play-book-downloader' ? path.join(root, 'bin', 'libgourou') : null;
  } catch {
    return null;
  }
}

function localLibgourouDirs(): string[] {
  const directories = [path.resolve(path.dirname(process.execPath), 'libgourou')];
  const sourceDir = sourceLibgourouDir();
  if (sourceDir) directories.push(sourceDir);
  return directories;
}

function findBinary(name: string): string | null {
  for (const directory of localLibgourouDirs()) {
    for (const binary of binaryNames(name)) {
      const candidate = path.join(directory, binary);
      if (isExecutable(candidate)) return candidate;
    }
  }

  for (const binary of binaryNames(name)) {
    const fromPath = Bun.which(binary);
    if (fromPath && isExecutable(fromPath)) return fromPath;
  }

  return null;
}

function existingPath(input: string): string | null {
  const expanded = expandHome(input);
  return fs.existsSync(expanded) ? expanded : null;
}

function existingExecutable(input: string): string | null {
  const expanded = expandHome(input);
  return isExecutable(expanded) ? expanded : null;
}

/** Find libgourou's `adept_remove` tool. */
export function findAdeptRemove(): string | null {
  const configured = process.env.ADEPT_REMOVE_PATH;
  if (configured) return existingExecutable(configured);

  return findBinary('adept_remove');
}

/** Find libgourou's `adept_activate` tool. */
export function findAdeptActivate(): string | null {
  const configured = process.env.ADEPT_ACTIVATE_PATH;
  if (configured) return existingExecutable(configured);

  return findBinary('adept_activate');
}

/** Find libgourou's `acsmdownloader` tool. */
export function findAcsmDownloader(): string | null {
  const configured = process.env.ACSM_DOWNLOADER_PATH;
  if (configured) return existingExecutable(configured);

  return findBinary('acsmdownloader');
}

/** Find the libcurl cookie hook used to give acsmdownloader Google cookies. */
export function findCookieHook(): string | null {
  const configured = process.env.ADEPT_COOKIE_HOOK;
  if (configured) return existingPath(configured);

  for (const directory of localLibgourouDirs()) {
    const candidate = path.join(directory, 'libadeptcookie.so');
    if (fs.existsSync(candidate)) return candidate;
  }

  return null;
}

function hasAdeptFiles(directory: string): boolean {
  return ['device.xml', 'activation.xml', 'devicesalt'].every((file) =>
    fs.existsSync(path.join(directory, file)),
  );
}

/** Find an activated `.adept` directory. */
export function findAdeptDir(): string | null {
  const configured = process.env.ADEPT_DIR;
  if (configured) {
    const expanded = expandHome(configured);
    return hasAdeptFiles(expanded) ? expanded : null;
  }

  const candidates = [
    path.resolve(process.cwd(), 'bin', 'libgourou', '.adept'),
    path.join(os.homedir(), '.config', 'adept'),
    path.join(process.cwd(), '.adept'),
    path.join(process.cwd(), '.adobe-digital-editions'),
  ];

  return candidates.find(hasAdeptFiles) ?? null;
}

export function hasAdobeDrmBackend(): boolean {
  return Boolean(findAcsmDownloader() && findAdeptRemove());
}

function toolEnv(tool: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const libDir = path.dirname(tool);
  const certFile = process.platform === 'win32' ? path.join(libDir, 'ca-bundle.crt') : null;
  const opensslModules = path.join(libDir, 'ossl-modules');
  return {
    ...process.env,
    ...(certFile && fs.existsSync(certFile) ? { SSL_CERT_FILE: certFile } : {}),
    ...(fs.existsSync(opensslModules) ? { OPENSSL_MODULES: opensslModules } : {}),
    ...extra,
    LD_LIBRARY_PATH: [libDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(path.delimiter),
    DYLD_LIBRARY_PATH: [libDir, process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(path.delimiter),
  };
}

interface ToolOptions {
  timeoutMs?: number;
  onLine?: (line: string) => void;
  ignoreLine?: (line: string) => boolean;
  env?: NodeJS.ProcessEnv;
}

async function runTool(tool: string, args: string[], options: ToolOptions = {}): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 5 * 60_000;
  const proc = (() => {
    try {
      return Bun.spawn([tool, ...args], {
        stdout: 'pipe',
        stderr: 'pipe',
        env: toolEnv(tool, options.env),
      });
    } catch (error) {
      throw new AppError(`Could not start ${path.basename(tool)}.`, {
        code: 'ADEPT_TOOL_START_FAILED',
        hint: 'Run `playbook doctor` to check the libgourou installation.',
        cause: error,
      });
    }
  })();

  const output: string[] = [];
  let pending = '';
  let cancelled = false;
  const decoder = new TextDecoder();

  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (options.ignoreLine?.(trimmed)) return;

    output.push(trimmed);
    if (output.length > 40) output.shift();
    options.onLine?.(trimmed);
  };

  async function pump(stream: ReadableStream<Uint8Array>): Promise<void> {
    const reader = stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      pending += decoder.decode(value, { stream: true });
      let index: number;
      while ((index = pending.indexOf('\n')) >= 0) {
        handleLine(pending.slice(0, index));
        pending = pending.slice(index + 1);
      }
    }
  }

  const onSignal = (): void => {
    cancelled = true;
    proc.kill();
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, timeoutMs);

  const exited = proc.exited;

  try {
    await Promise.all([exited, pump(proc.stdout), pump(proc.stderr)]);
    handleLine(pending);
  } finally {
    clearTimeout(timer);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    if (proc.exitCode === null) {
      try {
        proc.kill();
      } catch {
        // The process already exited.
      }
    }
  }

  if (cancelled) throw new CancelledError();
  if (timedOut) {
    throw new AppError(`${path.basename(tool)} timed out after ${Math.round(timeoutMs / 1000)}s.`, {
      code: 'ADEPT_TOOL_TIMEOUT',
    });
  }

  const exitCode = await exited;
  if (exitCode !== 0) {
    throw new AppError(`${path.basename(tool)} failed with exit code ${exitCode}.`, {
      hint: output.join('\n') || 'Run adept_activate first, then try again.',
      code: 'ADEPT_TOOL_FAILED',
    });
  }
}

/** Fulfill an ACSM license into an encrypted PDF/EPUB with `acsmdownloader`. */
export async function fulfillAcsm(
  acsmPath: string,
  outputDir: string,
  outputFile: string,
  onLine?: (line: string) => void,
  env?: NodeJS.ProcessEnv,
): Promise<void> {
  const tool = findAcsmDownloader();
  if (!tool) {
    throw new AppError('acsmdownloader is not available.', {
      hint: 'Run `bun run setup` to install libgourou, or set ACSM_DOWNLOADER_PATH.',
      code: 'ADEPT_TOOL_MISSING',
    });
  }

  await runTool(tool, ['-o', path.join(outputDir, outputFile), acsmPath], {
    timeoutMs: 10 * 60_000,
    onLine,
    env,
    ignoreLine: (line) => line.startsWith('WARNING: ACSM file expired'),
  });
}

/**
 * Remove Adobe ADEPT DRM from an encrypted PDF/EPUB with a native
 * `adept_remove` binary.
 */
export async function removeAdobeDrm(inputPath: string, outputPath: string): Promise<void> {
  const tool = findAdeptRemove();
  if (!tool) {
    throw new AppError('Adobe DRM removal is not available.', {
      hint: 'Run `bun run setup` to install libgourou, or set ADEPT_REMOVE_PATH.',
      code: 'ADEPT_TOOL_MISSING',
    });
  }

  await runTool(tool, ['-o', outputPath, inputPath], { timeoutMs: 5 * 60_000 });
}
