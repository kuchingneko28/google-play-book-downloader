/**
 * Google Play Book Downloader setup — install dependencies, build, and
 * optionally install libgourou for ACSM decryption.
 */

import { $ } from 'bun';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findAdeptActivate, findAdeptDir, findAdeptRemove } from './utils/adobe';

/**
 * Setup runs before `bun install`, so it must not import @clack/prompts or the
 * full UI barrel. Keep this logger self-contained.
 */
const log = {
  info: (message: string): void => console.log(`• ${message}`),
  success: (message: string): void => console.log(`✔ ${message}`),
  warn: (message: string): void => console.warn(`▲ ${message}`),
  error: (message: string): void => console.error(`✖ ${message}`),
};

const LIBGOUROU_DIR = path.resolve(process.cwd(), 'bin', 'libgourou');
const LIBGOUROU_BINARIES = ['adept_remove', 'adept_activate', 'acsmdownloader'];

function defaultLibgourouUrl(): string | null {
  const platform = process.platform === 'win32' ? 'libgourou-windows-x64.zip' : 'libgourou-linux-x64.zip';
  if (process.platform !== 'linux' && process.platform !== 'win32') return null;

  return `https://github.com/kuchingneko28/google-play-book-downloader/releases/latest/download/${platform}`;
}

function findFiles(root: string): string[] {
  const files: string[] = [];
  const stack = [root];

  while (stack.length > 0) {
    const directory = stack.pop()!;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else {
        files.push(fullPath);
      }
    }
  }

  return files;
}

async function downloadFile(url: string, destination: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  await Bun.write(destination, await response.arrayBuffer());
}

async function installLibgourou(): Promise<void> {
  const existing = findAdeptRemove();
  if (existing) {
    log.success(`libgourou already installed: ${existing}`);
    return;
  }

  const url = process.env.LIBGOUROU_URL || defaultLibgourouUrl();
  if (!url) {
    log.warn('libgourou not found. Install libgourou-utils, or set LIBGOUROU_URL to a release archive.');
    return;
  }

  const tempDir = path.resolve(process.cwd(), 'temp_gourou');
  fs.rmSync(tempDir, { recursive: true, force: true });
  fs.mkdirSync(tempDir, { recursive: true });

  const fileName = path.basename(new URL(url).pathname) || 'libgourou';
  const archive = path.join(tempDir, fileName);
  const extractDir = path.join(tempDir, 'extract');

  try {
    log.info('Downloading libgourou...');
    await downloadFile(url, archive);
    fs.mkdirSync(extractDir, { recursive: true });

    if (/\.zip$/i.test(archive)) {
      if (process.platform === 'win32') {
        const command = `Expand-Archive -LiteralPath '${archive.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`;
        await $`powershell -NoProfile -Command ${command}`;
      } else {
        await $`unzip -q -o ${archive} -d ${extractDir}`;
      }
    } else if (/\.(tar\.gz|tgz|tar|tar\.xz|txz)$/i.test(archive)) {
      await $`tar -xf ${archive} -C ${extractDir}`;
    } else {
      fs.copyFileSync(archive, path.join(extractDir, fileName));
    }

    fs.mkdirSync(LIBGOUROU_DIR, { recursive: true });
    if (process.platform === 'win32') {
      // MSYS libgourou uses <root>/tmp for mkstemp.
      fs.mkdirSync(path.join(LIBGOUROU_DIR, 'tmp'), { recursive: true });
    }
    const extracted = findFiles(extractDir);
    const byName = new Map(extracted.map((file) => [path.basename(file), file]));
    let installed = 0;

    for (const baseName of LIBGOUROU_BINARIES) {
      const candidates = process.platform === 'win32' ? [`${baseName}.exe`, baseName] : [baseName];
      const match = candidates
        .map((candidate) => byName.get(candidate))
        .find((value): value is string => Boolean(value));
      if (!match) continue;

      const destination = path.join(LIBGOUROU_DIR, path.basename(match));
      fs.copyFileSync(match, destination);
      if (process.platform !== 'win32') fs.chmodSync(destination, 0o755);
      installed++;
    }

    for (const file of extracted) {
      const baseName = path.basename(file);
      if (!/\.(dll|so(?:\.\d+)*|dylib)$/i.test(baseName)) continue;

      // OpenSSL providers (notably legacy) must keep their module directory.
      const isProvider = file.includes(`${path.sep}ossl-modules${path.sep}`);
      const destinationDir = isProvider ? path.join(LIBGOUROU_DIR, 'ossl-modules') : LIBGOUROU_DIR;
      fs.mkdirSync(destinationDir, { recursive: true });
      fs.copyFileSync(file, path.join(destinationDir, baseName));
    }

    // Windows libgourou (MSYS libcurl) needs an explicit CA bundle because its
    // compiled-in /usr/ssl path does not exist outside an MSYS installation.
    const certBundle = byName.get('ca-bundle.crt');
    if (certBundle) {
      fs.copyFileSync(certBundle, path.join(LIBGOUROU_DIR, 'ca-bundle.crt'));
    }

    if (installed === 0) {
      log.warn(`No libgourou binaries found in ${fileName}.`);
      return;
    }

    log.success(`libgourou installed to ${LIBGOUROU_DIR}`);

    const activate = findAdeptActivate();
    if (activate && !findAdeptDir()) {
      const outputDir = path.join(os.homedir(), '.config', 'adept');
      fs.mkdirSync(outputDir, { recursive: true });
      log.info('Activate Adobe DRM support once:');
      log.info(`${activate} --anonymous --random-serial --output-dir "${outputDir}"`);
    }
  } catch (error) {
    log.warn(`libgourou install failed: ${error instanceof Error ? error.message : String(error)}`);
    log.warn('Install libgourou-utils from your package manager, or set LIBGOUROU_URL to a release archive.');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function buildCookieHook(): Promise<void> {
  if (process.platform !== 'linux') {
    log.info('Skipping libcurl cookie hook (patched libgourou uses ADEPT_COOKIE_FILE on this platform).');
    return;
  }

  const compiler = Bun.which('cc') ?? Bun.which('gcc');
  if (!compiler) {
    log.warn('No C compiler found; acsmdownloader may hit HTTP 429 without the cookie hook.');
    return;
  }

  const source = path.resolve(process.cwd(), 'src', 'native', 'curl-cookie.c');
  if (!fs.existsSync(source)) return;

  const output = path.join(LIBGOUROU_DIR, 'libadeptcookie.so');
  fs.mkdirSync(LIBGOUROU_DIR, { recursive: true });

  try {
    await $`${compiler} -shared -fPIC -O2 -o ${output} ${source} -ldl`;
    log.success(`libcurl cookie hook built: ${output}`);
  } catch (error) {
    log.warn(
      `Could not build libcurl cookie hook: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function main(): Promise<void> {
  log.info('Installing dependencies...');
  await $`bun install`;

  log.info('Building project...');
  try {
    await $`bun run build`;
    const binary = process.platform === 'win32' ? 'bin/playbook.exe' : 'bin/playbook';
    log.success(`Build complete! Run ${binary} --help`);
  } catch {
    log.error('Build failed.');
    process.exit(1);
  }

  await installLibgourou();
  await buildCookieHook();
}

main().catch((error: unknown) => {
  log.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
