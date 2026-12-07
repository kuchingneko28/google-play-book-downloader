import crypto from 'node:crypto';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib';
import type { PDFObject } from 'pdf-lib';
import type { AdeptKey } from './activation';
import { AdeptDecryptError } from './errors';
import { extractBookKeyFromRights, inflateAdeptData, parseRightsXml } from './rights';

interface EbxObject {
  ref: PDFRef;
  dict: PDFDict;
}

/** Tiny RC4 implementation; Adobe ADEPT PDF v4 uses RC4 per object. */
export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const state = new Uint8Array(256);
  for (let index = 0; index < 256; index++) state[index] = index;

  let j = 0;
  for (let index = 0; index < 256; index++) {
    j = (j + state[index] + key[index % key.length]) & 0xff;
    const tmp = state[index];
    state[index] = state[j];
    state[j] = tmp;
  }

  const output = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let index = 0; index < data.length; index++) {
    i = (i + 1) & 0xff;
    j = (j + state[i]) & 0xff;
    const tmp = state[i];
    state[i] = state[j];
    state[j] = tmp;
    output[index] = data[index] ^ state[(state[i] + state[j]) & 0xff];
  }
  return output;
}

function objectKey(bookKey: Buffer, ref: PDFRef): Buffer {
  const suffix = Buffer.alloc(5);
  suffix.writeUIntLE(ref.objectNumber & 0xffffff, 0, 3);
  suffix.writeUIntLE(ref.generationNumber & 0xffff, 3, 2);
  return crypto
    .createHash('md5')
    .update(Buffer.concat([bookKey, suffix]))
    .digest();
}

function decryptValue(value: PDFObject, key: Buffer): PDFObject {
  if (value instanceof PDFString || value instanceof PDFHexString) {
    const plain = rc4(key, value.asBytes());
    return PDFHexString.of(Buffer.from(plain).toString('hex'));
  }

  if (value instanceof PDFDict) {
    for (const [name, child] of value.entries()) {
      const next = decryptValue(child, key);
      if (next !== child) value.set(name, next);
    }
    return value;
  }

  if (value instanceof PDFArray) {
    for (let index = 0; index < value.size(); index++) {
      const child = value.get(index);
      const next = decryptValue(child, key);
      if (next !== child) value.set(index, next);
    }
    return value;
  }

  return value;
}

function findEbx(pdf: PDFDocument): EbxObject | null {
  const objects = pdf.context.enumerateIndirectObjects();
  for (let index = objects.length - 1; index >= 0; index--) {
    const [ref, object] = objects[index];
    if (!(object instanceof PDFDict)) continue;
    if (object.get(PDFName.of('Filter'))?.toString() !== '/EBX_HANDLER') continue;
    return { ref, dict: object };
  }
  return null;
}

function licenseText(dict: PDFDict): string | null {
  const value = dict.get(PDFName.of('ADEPT_LICENSE'));
  if (value instanceof PDFString || value instanceof PDFHexString) {
    return Buffer.from(value.asBytes()).toString('latin1');
  }
  return null;
}

function hasObjectStreams(pdf: PDFDocument): boolean {
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    const dict = object instanceof PDFStream ? object.dict : object instanceof PDFDict ? object : null;
    if (dict?.get(PDFName.of('Type'))?.toString() === '/ObjStm') return true;
  }
  return false;
}

export function isAdeptPdf(input: Uint8Array): boolean {
  const bytes = Buffer.from(input);
  return bytes.includes('/EBX_HANDLER') && bytes.includes('/ADEPT_LICENSE');
}

/**
 * Remove Adobe ADEPT DRM from a PDF.
 *
 * Google Play PDFs use the `EBX_HANDLER` filter with a deflated
 * `ADEPT_LICENSE` string. The license contains the same RSA-wrapped AES key
 * as EPUB; every PDF object is then RC4-decrypted with an object-specific
 * MD5-derived key.
 *
 * PDFs with object streams are rejected for now so the caller can fall back
 * to a reader rebuild.
 */
export async function decryptAdeptPdf(
  input: Uint8Array,
  key: AdeptKey,
  options: { rightsXml?: string } = {},
): Promise<Uint8Array> {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false });
  } catch (error) {
    throw new AdeptDecryptError('Could not parse the Adobe ADEPT PDF.', { cause: error });
  }

  if (hasObjectStreams(pdf)) {
    throw new AdeptDecryptError('PDF object streams are not supported by the built-in backend yet.');
  }

  const ebx = findEbx(pdf);
  if (!ebx) throw new AdeptDecryptError('No EBX_HANDLER object found in the PDF.');

  const version = ebx.dict.get(PDFName.of('V'));
  const versionNumber = version instanceof PDFNumber ? version.asNumber() : 0;
  if (versionNumber !== 4) {
    throw new AdeptDecryptError(`Unsupported EBX_HANDLER version: ${versionNumber}`);
  }

  let rightsXml = options.rightsXml;
  if (!rightsXml) {
    const encodedLicense = licenseText(ebx.dict);
    if (!encodedLicense) throw new AdeptDecryptError('No ADEPT_LICENSE found in the PDF.');

    let padded = encodedLicense.replace(/\s+/g, '');
    while (padded.length % 4 !== 0) padded += '=';

    const compressed = Buffer.from(padded, 'base64');
    rightsXml = inflateAdeptData(compressed).toString('utf-8');
  }

  const rights = parseRightsXml(rightsXml, 'ADEPT_LICENSE');
  const bookKey = extractBookKeyFromRights(rights, key);

  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (ref === ebx.ref) continue;

    const dict = object instanceof PDFStream ? object.dict : object instanceof PDFDict ? object : null;
    if (dict?.get(PDFName.of('Type'))?.toString() === '/XRef') continue;

    const keyForObject = objectKey(bookKey, ref);

    if (object instanceof PDFRawStream) {
      decryptValue(object.dict, keyForObject);
      const plain = rc4(keyForObject, object.contents);
      pdf.context.assign(ref, PDFRawStream.of(object.dict, plain));
    } else {
      decryptValue(object, keyForObject);
    }
  }

  delete pdf.context.trailerInfo.Encrypt;
  if (!pdf.context.delete(ebx.ref)) {
    throw new AdeptDecryptError('Could not remove the Adobe encryption object from the PDF.');
  }

  try {
    const saved = await pdf.save({ useObjectStreams: false, updateFieldAppearances: false });
    return new Uint8Array(saved);
  } catch (error) {
    throw new AdeptDecryptError('Could not save the decrypted PDF.', { cause: error });
  }
}
