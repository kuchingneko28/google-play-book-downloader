import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import {
  clearAdeptKeyCache,
  decryptAdeptEpub,
  isAdeptEpub,
  loadAdeptKey,
  parseAdeptPrivateKey,
} from '../adept';

const fixtures = path.join(import.meta.dir, 'fixtures');
const encrypted = new Uint8Array(fs.readFileSync(path.join(fixtures, 'adept-test.epub')));
const keyDer = fs.readFileSync(path.join(fixtures, 'adept-test-key.der'));

const tempDirs: string[] = [];

function tempDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-adept-'));
  tempDirs.push(directory);
  return directory;
}

afterEach(() => {
  clearAdeptKeyCache();
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('ADEPT EPUB decryption', () => {
  it('detects and decrypts an Adobe ADEPT EPUB', () => {
    const key = parseAdeptPrivateKey(keyDer);
    expect(isAdeptEpub(encrypted)).toBe(true);

    const decrypted = decryptAdeptEpub(encrypted, key);
    const files = unzipSync(decrypted);

    expect(files['META-INF/rights.xml']).toBeUndefined();
    expect(files['META-INF/encryption.xml']).toBeUndefined();
    expect(new TextDecoder().decode(files['OEBPS/chapter1.xhtml'])).toContain(
      'Test Adobe ADEPT ebook content.',
    );
  });

  it('fails when the encrypted book key does not match the activation', () => {
    const key = parseAdeptPrivateKey(keyDer);
    const files = unzipSync(encrypted);
    const rights = new TextDecoder().decode(files['META-INF/rights.xml']);
    const tampered = rights.replace(
      /(<(?:adept:)?encryptedKey[^>]*>)[^<]+(<\/)/,
      `$1${Buffer.alloc(128, 0x42).toString('base64')}$2`,
    );
    files['META-INF/rights.xml'] = new TextEncoder().encode(tampered);

    const broken = zipSync(files);
    expect(() => decryptAdeptEpub(broken, key)).toThrow();
  });

  it('loads the privateLicenseKey from activation.xml', () => {
    const directory = tempDir();
    fs.writeFileSync(
      path.join(directory, 'activation.xml'),
      `<?xml version="1.0"?>
<activationInfo xmlns:adept="http://ns.adobe.com/adept">
  <adept:credentials>
    <adept:privateLicenseKey>${keyDer.toString('base64')}</adept:privateLicenseKey>
  </adept:credentials>
</activationInfo>
`,
    );

    const key = loadAdeptKey({ directory, refresh: true });
    expect(key.privateKey.n.bitLength()).toBeGreaterThanOrEqual(1024);
  });
});
