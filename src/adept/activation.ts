import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import forge from 'node-forge';
import { defaultAdeptDir, expandHome } from '../utils/home';
import { ADEPT_NS } from './constants';
import { AdeptKeyError } from './errors';
import { elementText, elements, parseAdeptXml } from './xml';

export interface AdeptKey {
  /** DER-encoded RSA private key from `<privateLicenseKey>`. */
  der: Buffer;
  privateKey: forge.pki.rsa.PrivateKey;
}

export interface AdeptPkcs12 {
  privateKey: forge.pki.rsa.PrivateKey;
  certificateDer: Buffer;
}

export interface AdeptActivation {
  directory: string;
  key: AdeptKey;
  pkcs12: AdeptPkcs12;
  deviceKey: Buffer;
  userUUID: string;
  deviceUUID: string;
  fingerprint: string;
  deviceType: string;
  activationURL?: string;
  licenseCertificate?: string;
  authenticationCertificate?: string;
  softwareVersion?: string;
  clientOS?: string;
  clientLocale?: string;
}

export interface LoadAdeptOptions {
  directory?: string;
  keyPath?: string;
  refresh?: boolean;
}

const keyCache = new Map<string, AdeptKey>();

function forgeKeyFromDer(der: Buffer): forge.pki.rsa.PrivateKey {
  const asn1 = forge.asn1.fromDer(forge.util.createBuffer(der.toString('binary')));
  return forge.pki.privateKeyFromAsn1(asn1) as forge.pki.rsa.PrivateKey;
}

/** Parse a PKCS#1 or PKCS#8 RSA private key in DER form. */
export function parseAdeptPrivateKey(der: Buffer): AdeptKey {
  if (der.length === 0) throw new AdeptKeyError('The Adobe private key is empty.');

  try {
    return { der, privateKey: forgeKeyFromDer(der) };
  } catch (first) {
    // Some activations store a PKCS#8 key. Let Node normalize it to PKCS#1.
    try {
      const keyObject = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
      const pkcs1 = Buffer.from(keyObject.export({ type: 'pkcs1', format: 'der' }));
      return { der: pkcs1, privateKey: forgeKeyFromDer(pkcs1) };
    } catch {
      throw new AdeptKeyError('Could not parse the Adobe RSA private key.', { cause: first });
    }
  }
}

function parseKeyFile(filePath: string): AdeptKey {
  const content = fs.readFileSync(filePath);
  const text = content.toString('utf-8');

  if (text.includes('BEGIN') && text.includes('PRIVATE KEY')) {
    const privateKey = forge.pki.privateKeyFromPem(text) as forge.pki.rsa.PrivateKey;
    const der = forge.asn1.toDer(forge.pki.privateKeyToAsn1(privateKey)).getBytes();
    return { der: Buffer.from(der, 'binary'), privateKey };
  }

  return parseAdeptPrivateKey(content);
}

/** Decrypt the activation's PKCS#12 signing key and certificate. */
function parseActivationPkcs12(encoded: string, deviceKey: Buffer): AdeptPkcs12 {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(
      forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(encoded, 'base64').toString('binary'))),
      deviceKey.toString('base64'),
    );
  } catch (error) {
    throw new AdeptKeyError('Could not unlock the Adobe PKCS#12 bundle with the device key.', {
      cause: error,
    });
  }

  const keyBag = Object.values(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })).flat()[0];
  if (!keyBag?.key) throw new AdeptKeyError('The Adobe activation has no signing private key.');

  const certBag = Object.values(p12.getBags({ bagType: forge.pki.oids.certBag })).flat()[0];
  const certificateDer = certBag?.cert
    ? Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(certBag.cert)).getBytes(), 'binary')
    : Buffer.alloc(0);

  return { privateKey: keyBag.key as forge.pki.rsa.PrivateKey, certificateDer };
}

/** Resolve the activated Adobe device directory. */
export function getAdeptDir(directory?: string): string {
  return path.resolve(expandHome(directory ?? process.env.ADEPT_DIR ?? defaultAdeptDir()));
}

/**
 * Load the user's private Adobe license key.
 *
 * Priority:
 *  1. `PLAYBOOK_ADEPT_KEY` / explicit `keyPath` (`.der`, PEM, or base64)
 *  2. `<activation-dir>/activation.xml` → `<privateLicenseKey>`
 */
export function loadAdeptKey(options: LoadAdeptOptions = {}): AdeptKey {
  const configured = options.keyPath ?? process.env.PLAYBOOK_ADEPT_KEY;
  const directory = getAdeptDir(options.directory);
  const cacheKey = configured ? path.resolve(expandHome(configured)) : path.join(directory, 'activation.xml');

  if (!options.refresh) {
    const cached = keyCache.get(cacheKey);
    if (cached) return cached;
  }

  if (configured) {
    const expanded = expandHome(configured);
    if (options.keyPath && /[\\/]/.test(options.keyPath) && !fs.existsSync(expanded)) {
      throw new AdeptKeyError(`Adobe key file not found: ${expanded}`);
    }
    if (fs.existsSync(expanded)) {
      const key = parseKeyFile(expanded);
      keyCache.set(cacheKey, key);
      return key;
    }

    // A raw base64 privateLicenseKey is also accepted.
    const key = parseAdeptPrivateKey(Buffer.from(configured, 'base64'));
    keyCache.set(cacheKey, key);
    return key;
  }

  const activationPath = path.join(directory, 'activation.xml');
  if (!fs.existsSync(activationPath)) {
    throw new AdeptKeyError(`Adobe activation not found at ${activationPath}.`);
  }

  const doc = parseAdeptXml(fs.readFileSync(activationPath, 'utf-8'), activationPath);
  const encoded = elementText(doc, 'privateLicenseKey');
  if (!encoded) {
    throw new AdeptKeyError(`No <privateLicenseKey> in ${activationPath}.`);
  }

  const key = parseAdeptPrivateKey(Buffer.from(encoded.replace(/\s+/g, ''), 'base64'));
  keyCache.set(cacheKey, key);
  return key;
}

/** Load key material and device metadata together. */
export function loadAdeptActivation(options: LoadAdeptOptions = {}): AdeptActivation {
  const directory = getAdeptDir(options.directory);
  const activationPath = path.join(directory, 'activation.xml');
  const devicePath = path.join(directory, 'device.xml');
  const saltPath = path.join(directory, 'devicesalt');

  for (const file of [activationPath, devicePath, saltPath]) {
    if (!fs.existsSync(file)) throw new AdeptKeyError(`Missing Adobe activation file: ${file}`);
  }

  const activationDoc = parseAdeptXml(fs.readFileSync(activationPath, 'utf-8'), activationPath);
  const deviceDoc = parseAdeptXml(fs.readFileSync(devicePath, 'utf-8'), devicePath);
  const deviceKey = fs.readFileSync(saltPath);
  if (deviceKey.length !== 16) {
    throw new AdeptKeyError(`Invalid Adobe device key length in ${saltPath}: expected 16 bytes.`);
  }
  const encodedPkcs12 = elementText(activationDoc, 'pkcs12');
  if (!encodedPkcs12) {
    throw new AdeptKeyError(`No <pkcs12> in ${activationPath}; this activation cannot fulfill ACSM files.`);
  }

  const userUUID = elementText(activationDoc, 'user');
  const deviceUUID = elementText(activationDoc, 'device');
  const fingerprint = elementText(activationDoc, 'fingerprint') ?? elementText(deviceDoc, 'fingerprint');
  const deviceType = elementText(activationDoc, 'deviceType') ?? elementText(deviceDoc, 'deviceType');
  if (!userUUID || !deviceUUID || !fingerprint || !deviceType) {
    throw new AdeptKeyError(
      `Activation in ${directory} is missing user, device, fingerprint, or deviceType.`,
    );
  }

  const pkcs12 = parseActivationPkcs12(encodedPkcs12, deviceKey);
  if (pkcs12.certificateDer.length === 0) {
    throw new AdeptKeyError(`Activation in ${directory} has no signing certificate.`);
  }

  const versions = new Map<string, string>();
  for (const element of elements(deviceDoc, ADEPT_NS, 'version')) {
    versions.set(element.getAttribute('name') ?? '', element.getAttribute('value') ?? '');
  }

  return {
    directory,
    key: loadAdeptKey({ ...options, directory }),
    pkcs12,
    deviceKey,
    userUUID,
    deviceUUID,
    fingerprint,
    deviceType,
    activationURL: elementText(activationDoc, 'activationURL'),
    licenseCertificate: elementText(activationDoc, 'licenseCertificate'),
    authenticationCertificate: elementText(activationDoc, 'authenticationCertificate'),
    softwareVersion: versions.get('hobbes'),
    clientOS: versions.get('clientOS'),
    clientLocale: versions.get('clientLocale'),
  };
}

export function clearAdeptKeyCache(): void {
  keyCache.clear();
}
