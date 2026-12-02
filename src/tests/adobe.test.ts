import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findAdeptDir, findAdeptRemove, findCookieHook, removeAdobeDrm } from '../utils/adobe';

const tempDirs: string[] = [];

function tempDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-adobe-'));
  tempDirs.push(directory);
  return directory;
}

function makeTool(directory: string, body: string): string {
  const tool = path.join(directory, 'adept_remove');
  fs.writeFileSync(tool, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return tool;
}

afterEach(() => {
  delete process.env.ADEPT_REMOVE_PATH;
  delete process.env.ADEPT_DIR;
  delete process.env.ADEPT_COOKIE_HOOK;
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('findCookieHook', () => {
  it('uses ADEPT_COOKIE_HOOK when it exists', () => {
    const directory = tempDir();
    const hook = path.join(directory, 'libadeptcookie.so');
    fs.writeFileSync(hook, '');
    process.env.ADEPT_COOKIE_HOOK = hook;
    expect(findCookieHook()).toBe(hook);
  });

  it('ignores a missing ADEPT_COOKIE_HOOK', () => {
    process.env.ADEPT_COOKIE_HOOK = path.join(os.tmpdir(), 'missing-cookie-hook.so');
    expect(findCookieHook()).toBeNull();
  });
});

describe('findAdeptRemove', () => {
  it('uses ADEPT_REMOVE_PATH when it exists', () => {
    const directory = tempDir();
    const tool = makeTool(directory, 'exit 0');
    process.env.ADEPT_REMOVE_PATH = tool;
    expect(findAdeptRemove()).toBe(tool);
  });

  it('ignores a missing ADEPT_REMOVE_PATH', () => {
    process.env.ADEPT_REMOVE_PATH = path.join(os.tmpdir(), 'missing-adept-remove');
    expect(findAdeptRemove()).toBeNull();
  });
});

describe('findAdeptDir', () => {
  it('detects a complete ADEPT_DIR', () => {
    const directory = tempDir();
    for (const file of ['device.xml', 'activation.xml', 'devicesalt']) {
      fs.writeFileSync(path.join(directory, file), 'x');
    }
    process.env.ADEPT_DIR = directory;
    expect(findAdeptDir()).toBe(directory);
  });

  it('returns null for an incomplete ADEPT_DIR', () => {
    const directory = tempDir();
    fs.writeFileSync(path.join(directory, 'device.xml'), 'x');
    process.env.ADEPT_DIR = directory;
    expect(findAdeptDir()).toBeNull();
  });
});

describe('removeAdobeDrm', () => {
  // These tests use a POSIX shell script as the mock binary.
  const posixIt = process.platform === 'win32' ? it.skip : it;

  posixIt('runs adept_remove with output and input paths', async () => {
    const directory = tempDir();
    const input = path.join(directory, 'book.pdf.encrypted');
    const output = path.join(directory, 'book.pdf');
    fs.writeFileSync(input, 'encrypted bytes');

    process.env.ADEPT_REMOVE_PATH = makeTool(directory, 'cp "$3" "$2"');
    await removeAdobeDrm(input, output);

    expect(fs.readFileSync(output, 'utf-8')).toBe('encrypted bytes');
  });

  posixIt('throws when adobe removal fails', async () => {
    const directory = tempDir();
    const input = path.join(directory, 'book.pdf.encrypted');
    const output = path.join(directory, 'book.pdf');
    fs.writeFileSync(input, 'encrypted bytes');

    process.env.ADEPT_REMOVE_PATH = makeTool(directory, 'echo "activation missing" >&2; exit 2');

    await expect(removeAdobeDrm(input, output)).rejects.toThrow(/adept_remove failed with exit code 2/);
  });
});
