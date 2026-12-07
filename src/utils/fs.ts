import fs from 'node:fs';
import path from 'node:path';

/**
 * Write a file through a temporary sibling and rename it into place. This
 * prevents a crash or Ctrl-C from leaving a half-written book or EPUB.
 */
export function writeFileAtomic(filePath: string, data: string | Uint8Array): void {
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true });

  const temporary = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${Math.random().toString(16).slice(2)}.part`,
  );

  try {
    fs.writeFileSync(temporary, data);
    try {
      fs.renameSync(temporary, filePath);
    } catch {
      // Windows cannot rename over an existing file.
      fs.copyFileSync(temporary, filePath);
    }
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
