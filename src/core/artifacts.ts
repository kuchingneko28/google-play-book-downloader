import fs from 'node:fs';
import path from 'node:path';
import type { GoogleBookMetadata, GoogleBookTocEntry } from '../api/types';
import { sanitizeFilename } from '../utils/paths';
import { unescapeHtml } from '../utils/text';

/** Sanitized book folder name, with a fallback when the title is unusable. */
export function bookDirectoryName(title: string, fallback = 'Untitled'): string {
  return sanitizeFilename(title) || fallback;
}

/** Folder holding one book's output files. */
export function bookDirectory(outputRoot: string, title: string, fallback = 'Untitled'): string {
  return path.join(outputRoot, bookDirectoryName(title, fallback));
}

/** Quick signature check so an interrupted download is not treated as complete. */
export function looksLikeBookFile(filePath: string, format: 'pdf' | 'epub'): boolean {
  try {
    const header = Buffer.alloc(format === 'pdf' ? 5 : 4);
    const fd = fs.openSync(filePath, 'r');
    try {
      const read = fs.readSync(fd, header, 0, header.length, 0);
      if (format === 'pdf') return read >= 5 && header.toString('ascii') === '%PDF-';
      return read >= 4 && header[0] === 0x50 && header[1] === 0x4b && header[2] === 3 && header[3] === 4;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

/** Writes the raw manifest metadata next to the downloaded book. */
export function writeMetadataFile(
  directory: string,
  title: string,
  metadata: GoogleBookMetadata | undefined,
): string {
  const target = path.join(directory, `${sanitizeFilename(title) || 'Untitled'}_metadata.json`);
  fs.writeFileSync(target, JSON.stringify(metadata ?? {}, null, 2), 'utf-8');
  return target;
}

/**
 * Writes a human-readable table of contents. Page numbers are only included
 * when the manifest actually provides them.
 */
export function writeTocFile(directory: string, title: string, entries: GoogleBookTocEntry[]): string | null {
  if (entries.length === 0) return null;

  const formatted = entries
    .map((entry) => {
      const indent = '  '.repeat(entry.depth ?? 0);
      const label = unescapeHtml(entry.label);
      const line = `${indent}${label}`.padEnd(60, '.');
      return entry.page_index === undefined ? line : `${line} p.${entry.page_index + 1}`;
    })
    .join('\n');

  const target = path.join(directory, `${sanitizeFilename(title) || 'Untitled'}_TOC.txt`);
  fs.writeFileSync(target, formatted, 'utf-8');
  return target;
}
