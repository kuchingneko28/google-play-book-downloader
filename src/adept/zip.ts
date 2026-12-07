import path from 'node:path';

/** Reject absolute paths, `..` segments, and empty names from an EPUB archive. */
export function safeZipName(name: string): boolean {
  if (!name || name.endsWith('/')) return false;
  const normalized = path.posix.normalize(name.replace(/\\/g, '/'));
  if (/^[A-Za-z]:\//.test(normalized) || normalized.startsWith('//')) return false;
  if (normalized === '..' || normalized.startsWith('../')) return false;
  if (path.posix.isAbsolute(normalized)) return false;
  return normalized.length > 0;
}
