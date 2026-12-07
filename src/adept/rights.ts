import crypto from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import type { Document } from '@xmldom/xmldom';
import type { AdeptKey } from './activation';
import { ADEPT_NS } from './constants';
import { AdeptDecryptError } from './errors';
import { elements, parseAdeptXml, uuidToBytes, xorBytes } from './xml';

/**
 * Adobe AES-compressed payloads occasionally lose their final deflate bytes.
 * Adobe's reference implementation appends a literal `Z` before inflating; do the same, then fall
 * back to the raw stream.
 */
export function inflateAdeptData(data: Buffer): Buffer {
  for (const candidate of [Buffer.concat([data, Buffer.from('Z')]), data]) {
    try {
      return inflateRawSync(candidate);
    } catch {
      // Try the next form.
    }
  }
  return data;
}

/**
 * Some ACSM keys carry a `keyType` attribute. Adobe encrypts the RSA block
 * once more with an AES key derived from that attribute and the three license
 * UUIDs. This mirrors Adobe's encrypted-key pre-pass.
 */
function unwrapHardenedKey(rights: Document, keyType: string, data: Buffer): Buffer {
  const parsed = Number.parseInt(keyType, 10);
  if (!Number.isFinite(parsed)) throw new AdeptDecryptError(`Invalid Adobe keyType: ${keyType}`);

  const digest = crypto.createHash('sha256').update(keyType, 'utf8').digest();
  const remainder = parsed % 16;

  const key = Buffer.concat([
    digest.subarray(remainder * 2, remainder * 2 + (16 - remainder)),
    digest.subarray(remainder, remainder * 2),
  ]);

  const resource = uuidToBytes(elements(rights, ADEPT_NS, 'resource')[0]?.textContent ?? undefined);
  const device = uuidToBytes(elements(rights, ADEPT_NS, 'device')[0]?.textContent ?? undefined);
  const fulfillment = elements(rights, ADEPT_NS, 'fulfillment')[0]?.textContent ?? undefined;

  const iv = xorBytes(resource, device, uuidToBytes(fulfillment));
  const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
  return Buffer.from(Buffer.concat([decipher.update(data), decipher.final()]));
}

export function parseRightsXml(xml: string, source = 'rights.xml'): Document {
  return parseAdeptXml(xml, source);
}

/** RSA-unwrap the 16-byte book key from rights.xml. */
export function extractBookKeyFromRights(rights: Document, key: AdeptKey): Buffer {
  const encryptedKey = elements(rights, ADEPT_NS, 'encryptedKey')[0];
  const encoded = encryptedKey?.textContent?.replace(/\s+/g, '');
  if (!encoded) throw new AdeptDecryptError('No <encryptedKey> found in Adobe rights.xml.');

  let encrypted: Buffer = Buffer.from(encoded, 'base64');
  const keyType = encryptedKey.getAttribute('keyType');
  if (keyType && Number.parseInt(keyType, 10) > 2) {
    encrypted = unwrapHardenedKey(rights, keyType, encrypted);
  }

  let decrypted: string;
  try {
    decrypted = key.privateKey.decrypt(encrypted.toString('binary'), 'RSAES-PKCS1-V1_5');
  } catch (error) {
    throw new AdeptDecryptError('Could not unwrap the book key with this Adobe activation.', {
      cause: error,
    });
  }

  const bookKey = Buffer.from(decrypted, 'binary');
  if (bookKey.length !== 16) {
    throw new AdeptDecryptError(`Unexpected book key length (${bookKey.length}); expected 16.`);
  }
  return bookKey;
}
