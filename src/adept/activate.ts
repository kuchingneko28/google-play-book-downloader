import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { XMLSerializer, type Document, type Element } from '@xmldom/xmldom';
import forge from 'node-forge';
import { defaultAdeptDir, ensureDirectory, expandHome } from '../utils/home';
import { ADEPT_NS } from './constants';
import { AdeptActivationError } from './errors';
import { addAdobeNonce } from './nonce';
import { signAdobeNode } from './sign';
import { elementText, parseAdeptXml } from './xml';

const ACTIVATION_SERVICE = 'https://adeactivate.adobe.com/adept';
const HOBBES_VERSION = '10.0.4';
const CLIENT_OS = os.platform();
const CLIENT_LOCALE = 'en';
const CLIENT_VERSION = '3.0.1.91394';

const ACTIVATION_FILES = ['activation.xml', 'device.xml', 'devicesalt'] as const;
const ADOBE_CLIENT_UA = 'book2png';

export interface ActivateOptions {
  directory?: string;
  force?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  onProgress?: (message: string) => void;
}

export interface ActivatedDevice {
  directory: string;
  userUUID: string;
  deviceUUID: string;
}

interface ServiceInfo {
  authURL: string;
  userInfoURL: string;
  activationURL: string;
  certificate: string;
  authenticationCertificate: string;
}

interface Credentials {
  user: string;
  pkcs12: string;
  licenseCertificate: string;
  privateLicenseKey: Buffer;
  p12PrivateKey: forge.pki.rsa.PrivateKey;
}

function documentRoot(doc: Document): Element {
  const root = doc.documentElement;
  if (!root) throw new AdeptActivationError('Adobe response has no root element.');
  return root;
}

function appendText(doc: Document, parent: Element, name: string, value: string): Element {
  const element = doc.createElementNS(ADEPT_NS, `adept:${name}`);
  element.appendChild(doc.createTextNode(value));
  parent.appendChild(element);
  return element;
}

function parseXml(xml: string, source: string): Document {
  return parseAdeptXml(xml, source);
}

/** Force Adobe endpoints to HTTPS; the legacy service advertises HTTP URLs. */
function secureAdobeUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.hostname === 'adobe.com' || url.hostname.endsWith('.adobe.com')) url.protocol = 'https:';
    return url.toString().replace(/\/$/, '');
  } catch {
    return value;
  }
}

function errorText(doc: Document): string | undefined {
  const root = doc.documentElement;
  if (root?.localName === 'error') {
    return root.getAttribute('data') || root.getAttribute('code') || 'Unknown Adobe error';
  }
  return undefined;
}

async function httpGet(url: string, options: ActivateOptions): Promise<string> {
  const response = await (options.fetchImpl ?? fetch)(url, {
    headers: { accept: '*/*', 'user-agent': ADOBE_CLIENT_UA },
    signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
  });
  if (!response.ok) throw new AdeptActivationError(`Adobe request failed (HTTP ${response.status}).`);
  return response.text();
}

async function httpPost(url: string, body: string, options: ActivateOptions): Promise<string> {
  const response = await (options.fetchImpl ?? fetch)(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/vnd.adobe.adept+xml',
      accept: '*/*',
      'user-agent': ADOBE_CLIENT_UA,
    },
    body,
    signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
  });
  if (!response.ok) throw new AdeptActivationError(`Adobe request failed (HTTP ${response.status}).`);
  return response.text();
}

async function loadServiceInfo(options: ActivateOptions): Promise<ServiceInfo> {
  const serviceXml = await httpGet(`${ACTIVATION_SERVICE}/ActivationServiceInfo`, options);
  const service = parseXml(serviceXml, 'ActivationServiceInfo');
  const serviceError = errorText(service);
  if (serviceError) throw new AdeptActivationError(`Adobe activation failed: ${serviceError}`);

  const authURL = secureAdobeUrl(elementText(service, 'authURL', ADEPT_NS) ?? '');
  const userInfoURL = secureAdobeUrl(elementText(service, 'userInfoURL', ADEPT_NS) ?? '');
  const certificate = elementText(service, 'certificate', ADEPT_NS);
  if (!authURL || !userInfoURL || !certificate) {
    throw new AdeptActivationError('Adobe activation service returned incomplete information.');
  }

  const authXml = await httpGet(`${authURL}/AuthenticationServiceInfo`, options);
  const auth = parseXml(authXml, 'AuthenticationServiceInfo');
  const authenticationCertificate = elementText(auth, 'certificate', ADEPT_NS);
  if (!authenticationCertificate) {
    throw new AdeptActivationError('Adobe authentication service returned no certificate.');
  }

  return {
    authURL,
    userInfoURL,
    activationURL: ACTIVATION_SERVICE,
    certificate,
    authenticationCertificate,
  };
}

function aesEncryptDeviceKey(deviceKey: Buffer, data: Buffer): Buffer {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-128-cbc', deviceKey, iv);
  return Buffer.concat([iv, cipher.update(data), cipher.final()]);
}

function aesDecryptDeviceKey(deviceKey: Buffer, data: Buffer): Buffer {
  const decipher = crypto.createDecipheriv('aes-128-cbc', deviceKey, data.subarray(0, 16));
  return Buffer.concat([decipher.update(data.subarray(16)), decipher.final()]);
}

function encryptForCertificate(certificateBase64: string, data: Buffer): Buffer {
  const cert = forge.pki.certificateFromAsn1(
    forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(certificateBase64, 'base64').toString('binary'))),
  );
  const encrypted = (cert.publicKey as forge.pki.rsa.PublicKey).encrypt(
    data.toString('binary'),
    'RSAES-PKCS1-V1_5',
  );
  return Buffer.from(encrypted, 'binary');
}

function makeSerial(): string {
  return crypto.createHash('sha1').update(crypto.randomBytes(256)).digest('hex');
}

function makeFingerprint(serial: string, deviceKey: Buffer): string {
  return crypto
    .createHash('sha1')
    .update(Buffer.concat([Buffer.from(serial, 'utf8'), deviceKey]))
    .digest('base64');
}

function createDeviceXml(serial: string, fingerprint: string): string {
  const doc = parseXml(`<?xml version="1.0"?><adept:deviceInfo xmlns:adept="${ADEPT_NS}"/>`, 'device.xml');
  const root = documentRoot(doc);
  appendText(doc, root, 'deviceType', 'standalone');
  appendText(doc, root, 'deviceClass', 'Desktop');
  appendText(doc, root, 'deviceSerial', serial);
  appendText(doc, root, 'deviceName', os.hostname() || 'playbook');

  const version = (name: string, value: string) => {
    const element = doc.createElementNS(ADEPT_NS, 'adept:version');
    element.setAttribute('name', name);
    element.setAttribute('value', value);
    root.appendChild(element);
  };
  version('hobbes', HOBBES_VERSION);
  version('clientOS', CLIENT_OS);
  version('clientLocale', CLIENT_LOCALE);

  appendText(doc, root, 'fingerprint', fingerprint);
  return new XMLSerializer().serializeToString(doc);
}

async function signInAnonymous(
  deviceKey: Buffer,
  service: ServiceInfo,
  options: ActivateOptions,
): Promise<Credentials> {
  const authPair = crypto.generateKeyPairSync('rsa', { modulusLength: 1024, publicExponent: 0x10001 });
  const licensePair = crypto.generateKeyPairSync('rsa', { modulusLength: 1024, publicExponent: 0x10001 });

  const publicAuth = authPair.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const privateAuth = authPair.privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer;
  const publicLicense = licensePair.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const privateLicense = licensePair.privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer;

  // device key + zero-length anonymous username + zero-length password
  const signInData = encryptForCertificate(
    service.authenticationCertificate,
    Buffer.concat([deviceKey, Buffer.from([0]), Buffer.from([0])]),
  );

  const doc = parseXml(
    `<?xml version="1.0"?><adept:signIn xmlns:adept="${ADEPT_NS}" method="anonymous"/>`,
    'SignInDirect request',
  );
  const root = documentRoot(doc);
  appendText(doc, root, 'signInData', signInData.toString('base64'));
  appendText(doc, root, 'publicAuthKey', publicAuth.toString('base64'));
  appendText(
    doc,
    root,
    'encryptedPrivateAuthKey',
    aesEncryptDeviceKey(deviceKey, privateAuth).toString('base64'),
  );
  appendText(doc, root, 'publicLicenseKey', publicLicense.toString('base64'));
  appendText(
    doc,
    root,
    'encryptedPrivateLicenseKey',
    aesEncryptDeviceKey(deviceKey, privateLicense).toString('base64'),
  );

  const response = await httpPost(
    `${service.authURL}/SignInDirect`,
    new XMLSerializer().serializeToString(doc),
    options,
  );
  const credentialsDoc = parseXml(response, 'SignInDirect response');
  const error = errorText(credentialsDoc);
  if (error) throw new AdeptActivationError(`Adobe anonymous sign-in failed: ${error}`);

  const user = elementText(credentialsDoc, 'user', ADEPT_NS);
  const pkcs12 = elementText(credentialsDoc, 'pkcs12', ADEPT_NS);
  const licenseCertificate = elementText(credentialsDoc, 'licenseCertificate', ADEPT_NS);
  const encryptedPrivateLicenseKey = elementText(credentialsDoc, 'encryptedPrivateLicenseKey', ADEPT_NS);
  if (!user || !pkcs12 || !licenseCertificate || !encryptedPrivateLicenseKey) {
    throw new AdeptActivationError('Adobe sign-in response is missing credential fields.');
  }

  const privateLicenseKey = aesDecryptDeviceKey(deviceKey, Buffer.from(encryptedPrivateLicenseKey, 'base64'));

  let p12PrivateKey: forge.pki.rsa.PrivateKey;
  try {
    const p12 = forge.pkcs12.pkcs12FromAsn1(
      forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(pkcs12, 'base64').toString('binary'))),
      deviceKey.toString('base64'),
    );
    const bag = Object.values(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })).flat()[0];
    if (!bag?.key) throw new Error('No private key in PKCS#12');
    p12PrivateKey = bag.key as forge.pki.rsa.PrivateKey;
  } catch (cause) {
    throw new AdeptActivationError('Could not parse the Adobe signing certificate.', { cause });
  }

  return { user, pkcs12, licenseCertificate, privateLicenseKey, p12PrivateKey };
}

async function activateDevice(
  fingerprint: string,
  service: ServiceInfo,
  credentials: Credentials,
  options: ActivateOptions,
): Promise<Element> {
  const doc = parseXml(
    `<?xml version="1.0"?><adept:activate xmlns:adept="${ADEPT_NS}" requestType="initial"/>`,
    'Activate request',
  );
  const root = documentRoot(doc);
  appendText(doc, root, 'fingerprint', fingerprint);
  appendText(doc, root, 'deviceType', 'standalone');
  appendText(doc, root, 'clientOS', CLIENT_OS);
  appendText(doc, root, 'clientLocale', CLIENT_LOCALE);
  appendText(doc, root, 'clientVersion', CLIENT_VERSION);

  const target = doc.createElementNS(ADEPT_NS, 'adept:targetDevice');
  root.appendChild(target);
  appendText(doc, target, 'softwareVersion', HOBBES_VERSION);
  appendText(doc, target, 'clientOS', CLIENT_OS);
  appendText(doc, target, 'clientLocale', CLIENT_LOCALE);
  appendText(doc, target, 'clientVersion', CLIENT_VERSION);
  appendText(doc, target, 'deviceType', 'standalone');
  appendText(doc, target, 'productName', 'ADOBE Digitial Editions');
  appendText(doc, target, 'fingerprint', fingerprint);

  addAdobeNonce(doc, root);
  appendText(doc, root, 'user', credentials.user);
  appendText(doc, root, 'signature', signAdobeNode(root, credentials.p12PrivateKey));

  const response = await httpPost(
    `${service.activationURL}/Activate`,
    new XMLSerializer().serializeToString(doc),
    options,
  );
  const tokenDoc = parseXml(response, 'Activate response');
  const error = errorText(tokenDoc);
  if (error) throw new AdeptActivationError(`Adobe device activation failed: ${error}`);

  const token = tokenDoc.getElementsByTagNameNS(ADEPT_NS, 'activationToken')[0];
  if (!token) throw new AdeptActivationError('Adobe activation response has no activation token.');
  return token;
}

function writeActivationXml(
  directory: string,
  service: ServiceInfo,
  credentials: Credentials,
  token: Element,
): void {
  const doc = parseXml(`<?xml version="1.0"?><activationInfo xmlns="${ADEPT_NS}"/>`, 'activation.xml');
  const root = documentRoot(doc);

  const info = doc.createElementNS(ADEPT_NS, 'adept:activationServiceInfo');
  root.appendChild(info);
  appendText(doc, info, 'authURL', service.authURL);
  appendText(doc, info, 'userInfoURL', service.userInfoURL);
  appendText(doc, info, 'activationURL', service.activationURL);
  appendText(doc, info, 'certificate', service.certificate);
  appendText(doc, info, 'authenticationCertificate', service.authenticationCertificate);

  const cred = doc.createElementNS(ADEPT_NS, 'adept:credentials');
  root.appendChild(cred);
  appendText(doc, cred, 'user', credentials.user);
  appendText(doc, cred, 'pkcs12', credentials.pkcs12);
  appendText(doc, cred, 'licenseCertificate', credentials.licenseCertificate);
  appendText(doc, cred, 'privateLicenseKey', credentials.privateLicenseKey.toString('base64'));
  appendText(doc, cred, 'authenticationCertificate', service.authenticationCertificate);

  root.appendChild(doc.importNode(token, true));
  fs.writeFileSync(
    path.join(directory, 'activation.xml'),
    new XMLSerializer().serializeToString(doc),
    'utf-8',
  );
}

/**
 * Create an anonymous Adobe activation locally without external tools.
 */
export async function createAnonymousActivation(options: ActivateOptions = {}): Promise<ActivatedDevice> {
  const directory = path.resolve(expandHome(options.directory ?? process.env.ADEPT_DIR ?? defaultAdeptDir()));
  const staging = `${directory}.tmp-${crypto.randomUUID()}`;

  if (!options.force && ACTIVATION_FILES.some((file) => fs.existsSync(path.join(directory, file)))) {
    throw new AdeptActivationError(`An Adobe activation already exists in ${directory}.`, {
      hint: 'Use --force to overwrite it, or import a backup with `playbook activation import`.',
    });
  }

  ensureDirectory(staging);
  try {
    options.onProgress?.('Contacting Adobe activation service...');
    const service = await loadServiceInfo(options);

    options.onProgress?.('Creating anonymous device...');
    const deviceKey = crypto.randomBytes(16);
    const serial = makeSerial();
    const fingerprint = makeFingerprint(serial, deviceKey);
    fs.writeFileSync(path.join(staging, 'devicesalt'), deviceKey);
    fs.writeFileSync(path.join(staging, 'device.xml'), createDeviceXml(serial, fingerprint), 'utf-8');

    options.onProgress?.('Signing in to Adobe...');
    const credentials = await signInAnonymous(deviceKey, service, options);

    options.onProgress?.('Activating Adobe device...');
    const token = await activateDevice(fingerprint, service, credentials, options);

    writeActivationXml(staging, service, credentials, token);
    for (const file of ['activation.xml', 'devicesalt']) {
      try {
        fs.chmodSync(path.join(staging, file), 0o600);
      } catch {
        // Best-effort.
      }
    }

    ensureDirectory(directory);
    try {
      fs.chmodSync(directory, 0o700);
    } catch {
      // Best-effort.
    }

    if (options.force && ACTIVATION_FILES.some((file) => fs.existsSync(path.join(directory, file)))) {
      const backup = `${directory}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      ensureDirectory(backup);
      for (const file of ACTIVATION_FILES) {
        const existing = path.join(directory, file);
        if (!fs.existsSync(existing)) continue;
        const destination = path.join(backup, file);
        fs.copyFileSync(existing, destination);
        if (file === 'devicesalt' || file === 'activation.xml') {
          try {
            fs.chmodSync(destination, 0o600);
          } catch {
            // Best-effort.
          }
        }
      }
      options.onProgress?.(`Existing activation backed up to ${backup}`);
    }

    for (const file of ACTIVATION_FILES) {
      const target = path.join(directory, file);
      fs.copyFileSync(path.join(staging, file), target);
      if (file === 'devicesalt' || file === 'activation.xml') {
        try {
          fs.chmodSync(target, 0o600);
        } catch {
          // Best-effort.
        }
      }
    }

    return {
      directory,
      userUUID: credentials.user,
      deviceUUID:
        elementText(
          parseXml(fs.readFileSync(path.join(directory, 'activation.xml'), 'utf-8'), 'activation.xml'),
          'device',
          ADEPT_NS,
        ) ?? '',
    };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
