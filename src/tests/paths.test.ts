import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandHome, resolveDirectory, sanitizeFilename } from '../utils/paths';

const tempDirs: string[] = [];

function tempDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-paths-'));
  tempDirs.push(directory);
  return directory;
}

afterEach(() => {
  delete process.env.PLAYBOOK_OUTPUT_DIR;
  delete process.env.PLAYBOOK_TEMP_DIR;
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('sanitizeFilename', () => {
  it('keeps readable titles and Unicode characters', () => {
    expect(sanitizeFilename('Dumai dan Kearifan Lokal')).toBe('Dumai dan Kearifan Lokal');
    expect(sanitizeFilename('Laskar Pelangi — Edisi Baru')).toBe('Laskar Pelangi — Edisi Baru');
    expect(sanitizeFilename('Buku 日本語')).toBe('Buku 日本語');
  });

  it('replaces filesystem-invalid characters and collapses whitespace', () => {
    expect(sanitizeFilename('A/B:C*D?"E"<F>|G')).toBe('A B C D E F G');
    expect(sanitizeFilename('  spaced   title  ')).toBe('spaced title');
  });

  it('trims leading and trailing dots and spaces', () => {
    expect(sanitizeFilename('...title...')).toBe('title');
    expect(sanitizeFilename('   title.   ')).toBe('title');
  });

  it('caps long titles without splitting surrogate pairs', () => {
    const safe = sanitizeFilename('😀'.repeat(200));
    expect(Buffer.byteLength(safe, 'utf8')).toBeLessThanOrEqual(180);
    expect(Array.from(safe)).toHaveLength(45);
  });

  it('prefixes Windows reserved names', () => {
    expect(sanitizeFilename('CON')).toBe('_CON');
    expect(sanitizeFilename('lpt1')).toBe('_lpt1');
    expect(sanitizeFilename('CON.pdf')).toBe('_CON.pdf');
  });

  it('returns an empty string when nothing usable remains', () => {
    expect(sanitizeFilename('...')).toBe('');
    expect(sanitizeFilename('   ')).toBe('');
  });
});

describe('output paths', () => {
  it('expands a leading home directory', () => {
    expect(expandHome('~/Books')).toBe(path.join(os.homedir(), 'Books'));
    expect(expandHome('/absolute/path')).toBe('/absolute/path');
  });

  it('creates missing directories', () => {
    const directory = path.join(tempDir(), 'nested', 'deeper');
    expect(resolveDirectory(directory)).toBe(directory);
    expect(fs.existsSync(directory)).toBe(true);
  });

  it('rejects a path that is a file', () => {
    const directory = tempDir();
    const file = path.join(directory, 'not-a-directory');
    fs.writeFileSync(file, 'x');

    expect(() => resolveDirectory(file, 'Output path')).toThrow(/Output path is not a directory/);
  });
});
