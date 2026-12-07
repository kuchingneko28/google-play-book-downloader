import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../ui/errors';
import { expandHome, playbookTempDir } from './home';

export { expandHome } from './home';

const INVALID_CHARS = /[<>:"/\\|?*\u0000-\u001F]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const MAX_BYTES = 120;

/** True for names Windows refuses even with an extension, e.g. `CON`. */
export function isWindowsReservedName(name: string): boolean {
  return WINDOWS_RESERVED.test(name);
}

/**
 * Make a title safe for a filename while keeping readable Unicode text.
 * Invalid path characters become spaces; trailing dots/spaces are removed.
 */
export function sanitizeFilename(name: string): string {
  let safe = name
    .normalize('NFC')
    .replace(INVALID_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '');

  if (!safe) return '';
  if (isWindowsReservedName(safe)) safe = `_${safe}`;

  let capped = '';
  for (const character of safe) {
    if (Buffer.byteLength(capped + character, 'utf8') > MAX_BYTES) break;
    capped += character;
  }

  return capped.replace(/[. ]+$/g, '');
}

/** Resolve a directory, creating it when needed and rejecting files. */
export function resolveDirectory(input: string, label = 'path', mode = 0o755): string {
  const directory = path.resolve(expandHome(input));

  if (fs.existsSync(directory) && !fs.statSync(directory).isDirectory()) {
    throw new AppError(`${label} is not a directory: ${directory}`, {
      hint: 'Pass a directory path, or remove the file with that name.',
      code: 'INVALID_PATH',
    });
  }
  if (!fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: true, mode });

  return directory;
}

export function getDownloadsDir(): string {
  return resolveDirectory(
    process.env.PLAYBOOK_OUTPUT_DIR || path.join(process.cwd(), 'downloads'),
    'Output path',
  );
}

export function getTempDir(): string {
  return resolveDirectory(process.env.PLAYBOOK_TEMP_DIR || playbookTempDir(), 'Temp path', 0o700);
}
