import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { decryptAdeptPdf, isAdeptPdf, parseAdeptPrivateKey, rc4 } from '../adept';

const fixtures = path.join(import.meta.dir, 'fixtures');
const keyDer = fs.readFileSync(path.join(fixtures, 'adept-test-key.der'));

describe('ADEPT PDF helpers', () => {
  it('implements the standard RC4 test vector', () => {
    const cipher = rc4(Buffer.from('Key'), Buffer.from('Plaintext'));
    expect(Buffer.from(cipher).toString('hex')).toBe('bbf316e8d940af0ad3');
  });

  it('recognises EBX_HANDLER PDFs', () => {
    expect(isAdeptPdf(Buffer.from('%PDF-1.4 /EBX_HANDLER /ADEPT_LICENSE'))).toBe(true);
    expect(isAdeptPdf(Buffer.from('%PDF-1.4 plain'))).toBe(false);
  });

  it('rejects a normal PDF without EBX_HANDLER', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const bytes = await pdf.save();
    const key = parseAdeptPrivateKey(keyDer);

    await expect(decryptAdeptPdf(bytes, key)).rejects.toThrow(/EBX_HANDLER/);
  });
});
