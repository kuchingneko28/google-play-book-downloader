import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CAC } from 'cac';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { createAnonymousActivation, getAdeptDir, loadAdeptActivation } from '../../adept';
import { AppError, logger } from '../../ui';
import { writeFileAtomic } from '../../utils/fs';
import { expandHome } from '../../utils/home';
import { runCommand } from '../run-command';

const ACTIVATION_FILES = ['activation.xml', 'device.xml', 'devicesalt'] as const;
const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
const MAX_ENTRY_BYTES = 2 * 1024 * 1024;

export interface ActivationOptions {
  force?: boolean;
}

export interface ActivationResult {
  action: 'create' | 'export' | 'import';
  path: string;
  directory: string;
  userUUID?: string;
}

const README = `playbook Adobe activation backup

Contains the three files needed to fulfill and decrypt ACSM books:
  - activation.xml
  - device.xml
  - devicesalt

Treat this archive like a password. Import it on another machine with:
  playbook activation import <file>
`;

function backupActivation(directory: string): void {
  if (!ACTIVATION_FILES.some((file) => fs.existsSync(path.join(directory, file)))) return;

  const backup = `${directory}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
  for (const file of ACTIVATION_FILES) {
    const source = path.join(directory, file);
    if (!fs.existsSync(source)) continue;
    const destination = path.join(backup, file);
    fs.copyFileSync(source, destination);
    if (file === 'devicesalt' || file === 'activation.xml') {
      try {
        fs.chmodSync(destination, 0o600);
      } catch {
        // Best-effort.
      }
    }
  }
  logger.info(`Existing activation backed up to ${backup}`);
}

export async function activationExportCommand(
  output?: string,
  options: ActivationOptions = {},
): Promise<ActivationResult> {
  const directory = getAdeptDir();
  for (const file of ACTIVATION_FILES) {
    if (!fs.existsSync(path.join(directory, file))) {
      throw new AppError(`Activation file not found: ${path.join(directory, file)}`, {
        code: 'ACTIVATION_NOT_FOUND',
        hint: 'Run `playbook setup` or import an activation from another machine first.',
      });
    }
  }
  loadAdeptActivation({ directory, refresh: true });

  const entries: Record<string, Uint8Array> = { 'README.txt': strToU8(README) };
  for (const file of ACTIVATION_FILES) {
    entries[file] = new Uint8Array(fs.readFileSync(path.join(directory, file)));
  }

  const target = path.resolve(expandHome(output ?? 'playbook-activation.zip'));
  if (fs.existsSync(target) && !options.force) {
    throw new AppError(`Export already exists: ${target}`, {
      code: 'OUTPUT_EXISTS',
      hint: 'Pass --force to overwrite it.',
    });
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  writeFileAtomic(target, zipSync(entries));
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(target, 0o600);
    } catch {
      // Best-effort.
    }
  }

  logger.success(`Activation exported: ${target}`);
  logger.info(`Source: ${directory}`);
  return { action: 'export', path: target, directory };
}

export async function activationImportCommand(
  input: string,
  options: ActivationOptions = {},
): Promise<ActivationResult> {
  const source = path.resolve(expandHome(input));
  if (!fs.existsSync(source)) {
    throw new AppError(`Activation archive not found: ${source}`, { code: 'FILE_NOT_FOUND' });
  }

  if (fs.statSync(source).size > MAX_ARCHIVE_BYTES) {
    throw new AppError('Activation archive is too large.', {
      code: 'INVALID_ACTIVATION_ARCHIVE',
    });
  }

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(fs.readFileSync(source)), {
      filter: (file) =>
        (ACTIVATION_FILES as readonly string[]).includes(file.name) && file.originalSize <= MAX_ENTRY_BYTES,
    });
  } catch (error) {
    throw new AppError('Could not read the activation archive.', {
      code: 'INVALID_ACTIVATION_ARCHIVE',
      cause: error,
    });
  }

  for (const file of ACTIVATION_FILES) {
    if (!entries[file]) {
      throw new AppError(`Activation archive is missing ${file}.`, {
        code: 'INVALID_ACTIVATION_ARCHIVE',
      });
    }
  }

  const directory = getAdeptDir();
  if (!options.force) {
    for (const file of ACTIVATION_FILES) {
      if (fs.existsSync(path.join(directory, file))) {
        throw new AppError(`Activation already exists in ${directory}.`, {
          code: 'ACTIVATION_EXISTS',
          hint: 'Pass --force to overwrite the existing activation.',
        });
      }
    }
  }

  const staging = `${directory}.tmp-${crypto.randomUUID()}`;
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  try {
    for (const file of ACTIVATION_FILES) {
      const privateFile = file === 'devicesalt' || file === 'activation.xml';
      fs.writeFileSync(path.join(staging, file), entries[file], {
        mode: privateFile ? 0o600 : 0o644,
      });
    }

    // Validate before touching the live activation directory.
    loadAdeptActivation({ directory: staging, refresh: true });

    if (options.force) backupActivation(directory);

    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(directory, 0o700);
    } catch {
      // Best-effort.
    }
    for (const file of ACTIVATION_FILES) {
      const target = path.join(directory, file);
      const privateFile = file === 'devicesalt' || file === 'activation.xml';
      writeFileAtomic(target, entries[file]);
      if (process.platform !== 'win32' && privateFile) {
        try {
          fs.chmodSync(target, 0o600);
        } catch {
          // Best-effort.
        }
      }
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }

  logger.success(`Activation imported: ${directory}`);
  return { action: 'import', path: source, directory };
}

export async function activationCreateCommand(options: ActivationOptions = {}): Promise<ActivationResult> {
  const activated = await createAnonymousActivation({
    force: options.force,
    onProgress: (message) => logger.info(message),
  });

  logger.success(`Activation created: ${activated.directory}`);
  logger.info(`Adobe user: ${activated.userUUID}`);
  return {
    action: 'create',
    path: activated.directory,
    directory: activated.directory,
    userUUID: activated.userUUID,
  };
}

export function register(cli: CAC): void {
  cli
    .command('activation <action> [file]', 'Create, export, or import the Adobe activation')
    .option('-f, --force', 'Overwrite an existing export or activation')
    .example('playbook activation create')
    .example('playbook activation export backup.zip')
    .example('playbook activation import backup.zip')
    .action(async (action: string, file: string | undefined, options: ActivationOptions) => {
      await runCommand('Activation', async () => {
        if (action === 'create') return activationCreateCommand(options);
        if (action === 'export') return activationExportCommand(file, options);
        if (action === 'import') {
          if (!file) {
            throw new AppError('An activation archive path is required.', {
              code: 'MISSING_FILE',
              hint: 'Example: playbook activation import backup.zip',
            });
          }
          return activationImportCommand(file, options);
        }

        throw new AppError(`Unknown activation action: ${action}`, {
          code: 'INVALID_ACTION',
          hint: 'Use `create`, `export`, or `import`.',
        });
      });
    });
}
