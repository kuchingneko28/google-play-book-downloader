import crypto from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import { XMLSerializer, type Document, type Element } from '@xmldom/xmldom';
import type { AdeptKey } from './activation';
import { ADEPT_AES_CBC, ADEPT_AES_CBC_UNCOMPRESSED, XMLENC_NS } from './constants';
import { AdeptDecryptError } from './errors';
import { extractBookKeyFromRights, inflateAdeptData, parseRightsXml } from './rights';
import { elements, parseAdeptXml } from './xml';
import { safeZipName } from './zip';

interface EncryptedResource {
  noDecompress: boolean;
}

interface EncryptionInfo {
  adept: Map<string, EncryptedResource>;
  unsupported: Set<string>;
  document: Document;
}

const textDecoder = new TextDecoder();

function decodeXml(zip: Record<string, Uint8Array>, name: string): Document {
  const data = zip[name];
  if (!data) {
    throw new AdeptDecryptError(`Not an Adobe ADEPT EPUB: missing ${name}.`);
  }
  return parseAdeptXml(textDecoder.decode(data), name);
}

function decodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseEncryption(encryption: Document): EncryptionInfo {
  const adept = new Map<string, EncryptedResource>();
  const unsupported = new Set<string>();

  for (const data of elements(encryption, XMLENC_NS, 'EncryptedData')) {
    const method = data.getElementsByTagNameNS(XMLENC_NS, 'EncryptionMethod')[0];
    const reference = data.getElementsByTagNameNS(XMLENC_NS, 'CipherReference')[0];
    const algorithm = method?.getAttribute('Algorithm');
    const uri = reference?.getAttribute('URI');

    if (!uri) continue;
    const decoded = decodeUri(uri);

    if (algorithm === ADEPT_AES_CBC) {
      adept.set(uri, { noDecompress: false });
      adept.set(decoded, { noDecompress: false });
    } else if (algorithm === ADEPT_AES_CBC_UNCOMPRESSED) {
      adept.set(uri, { noDecompress: true });
      adept.set(decoded, { noDecompress: true });
    } else {
      // Font obfuscation and vendor-specific entries are left untouched.
      unsupported.add(uri);
      unsupported.add(decoded);
    }
  }

  return { adept, unsupported, document: encryption };
}

function withoutAdeptEntries(encryption: Document): Uint8Array {
  for (const data of elements(encryption, XMLENC_NS, 'EncryptedData')) {
    const method = data.getElementsByTagNameNS(XMLENC_NS, 'EncryptionMethod')[0];
    const algorithm = method?.getAttribute('Algorithm');
    if (algorithm === ADEPT_AES_CBC || algorithm === ADEPT_AES_CBC_UNCOMPRESSED) {
      data.parentNode?.removeChild(data as Element);
    }
  }
  return new TextEncoder().encode(new XMLSerializer().serializeToString(encryption));
}

export function isAdeptEpub(input: Uint8Array): boolean {
  try {
    const zip = unzipSync(input, {
      filter: (file) => file.name === 'META-INF/rights.xml' || file.name === 'META-INF/encryption.xml',
    });
    return Boolean(zip['META-INF/rights.xml'] && zip['META-INF/encryption.xml']);
  } catch {
    return false;
  }
}

/**
 * Decrypt an Adobe ADEPT EPUB in memory.
 *
 * The implementation handles the two encryption methods Google Play Books
 * emits (`aes128-cbc` and `aes128-cbc-uncompressed`) and the optional
 * `keyType` hardening pass.
 */
export function decryptAdeptEpub(
  input: Uint8Array,
  key: AdeptKey,
  options: { rightsXml?: string } = {},
): Uint8Array {
  let zip: Record<string, Uint8Array>;
  try {
    zip = unzipSync(input);
  } catch (error) {
    throw new AdeptDecryptError('The file is not a valid EPUB/ZIP archive.', { cause: error });
  }

  const rights = options.rightsXml
    ? parseRightsXml(options.rightsXml, 'rights.xml')
    : decodeXml(zip, 'META-INF/rights.xml');
  const encryption = decodeXml(zip, 'META-INF/encryption.xml');
  const bookKey = extractBookKeyFromRights(rights, key);
  const { adept, unsupported, document: encryptionDocument } = parseEncryption(encryption);
  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  let keepEncryptionXml = false;

  for (const [name, data] of Object.entries(zip)) {
    if (!safeZipName(name)) continue;
    if (name === 'META-INF/rights.xml' || name === 'META-INF/encryption.xml') continue;

    if (unsupported.has(name)) {
      files[name] = [data, { level: 6 }];
      keepEncryptionXml = true;
      continue;
    }

    const resource = adept.get(name);
    if (!resource) {
      files[name] = [data, { level: 6 }];
      continue;
    }

    if (data.length < 16) {
      throw new AdeptDecryptError(`Encrypted EPUB resource is too short: ${name}`);
    }

    let plain: Buffer;
    try {
      const decipher = crypto.createDecipheriv('aes-128-cbc', bookKey, data.subarray(0, 16));
      plain = Buffer.concat([decipher.update(data.subarray(16)), decipher.final()]);
    } catch (error) {
      throw new AdeptDecryptError(`Could not decrypt EPUB resource: ${name}`, { cause: error });
    }

    files[name] = [resource.noDecompress ? plain : inflateAdeptData(plain), { level: 6 }];
  }

  if (keepEncryptionXml) {
    files['META-INF/encryption.xml'] = [withoutAdeptEntries(encryptionDocument), { level: 6 }];
  }

  const mimetype = files.mimetype;
  if (!mimetype) throw new AdeptDecryptError('EPUB is missing the mimetype entry.');
  delete files.mimetype;

  const ordered = {
    mimetype: [mimetype[0], { level: 0 as const }] as [Uint8Array, { level: 0 }],
    ...files,
  };

  return zipSync(ordered, { level: 6 });
}
