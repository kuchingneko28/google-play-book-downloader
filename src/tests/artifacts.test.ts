import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { looksLikeBookFile } from '../core/artifacts';

const tempDirs: string[] = [];

function tempDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-artifacts-'));
  tempDirs.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('looksLikeBookFile', () => {
  it('accepts PDF and EPUB signatures', () => {
    const directory = tempDir();
    const pdf = path.join(directory, 'book.pdf');
    const epub = path.join(directory, 'book.epub');
    fs.writeFileSync(pdf, '%PDF-1.7\n');
    fs.writeFileSync(epub, Buffer.from([0x50, 0x4b, 0x03, 0x04]));

    expect(looksLikeBookFile(pdf, 'pdf')).toBe(true);
    expect(looksLikeBookFile(epub, 'epub')).toBe(true);
  });

  it('rejects truncated or mismatched files', () => {
    const directory = tempDir();
    const empty = path.join(directory, 'empty.pdf');
    const text = path.join(directory, 'text.epub');
    fs.writeFileSync(empty, '');
    fs.writeFileSync(text, 'not a zip');

    expect(looksLikeBookFile(empty, 'pdf')).toBe(false);
    expect(looksLikeBookFile(text, 'epub')).toBe(false);
    expect(looksLikeBookFile(path.join(directory, 'missing.pdf'), 'pdf')).toBe(false);
  });
});
