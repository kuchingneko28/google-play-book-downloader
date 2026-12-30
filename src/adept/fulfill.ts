import os from 'node:os';
import { DOMParser, XMLSerializer, type Document, type Element } from '@xmldom/xmldom';
import { DEFAULT_USER_AGENT } from '../api/constants';
import { fetchWithRetry } from '../api/http';
import { logger } from '../ui';
import { isAdobeHost, isGoogleHost, isSecureGoogleHost } from '../utils/url';
import type { AdeptActivation } from './activation';
import { ADEPT_NS } from './constants';
import { AdeptFulfillError } from './errors';
import { addAdobeNonce } from './nonce';
import { signAdobeNode } from './sign';
import { elementText, elements, parseAdeptXml } from './xml';

const DC_NS = 'http://purl.org/dc/elements/1.1/';
// Adobe's ACS clients identify themselves this way; keep it for compatibility.
const ADOBE_CLIENT_UA = 'book2png';
const SOFTWARE_VERSIONS: Record<string, string> = {
  '9.0.1131.27': 'ADE WIN 9,0,1131,27',
  '9.3.58046': '2.0.1.78765',
  '10.0.85385': '3.0.1.91394',
  '12.0.123217': '4.0.3.123281',
  '12.5.4.186049': 'com.adobe.adobedigitaleditions.exe v4.5.10.186048',
  '12.5.4.187298': 'com.adobe.adobedigitaleditions.exe v4.5.11.187303',
};

export interface FulfillOptions {
  cookieHeader?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface FulfilledAcsm {
  format: 'epub' | 'pdf';
  /** The encrypted book file as downloaded from the operator. */
  bookBytes: Uint8Array;
  /** Adobe rights XML that must be attached to the book. */
  rightsXml: string;
  title?: string;
  downloadUrl: string;
}

function documentRoot(doc: Document): Element {
  const root = doc.documentElement;
  if (!root) throw new AdeptFulfillError('Adobe XML document has no root element.');
  return root;
}

function createText(doc: Document, parent: Element, name: string, value: string): Element {
  const element = doc.createElementNS(ADEPT_NS, `adept:${name}`);
  element.appendChild(doc.createTextNode(value));
  parent.appendChild(element);
  return element;
}

function directChild(parent: Element, localName: string): Element | undefined {
  for (let index = 0; index < parent.childNodes.length; index++) {
    const node = parent.childNodes[index];
    if (node.nodeType === 1 && (node as Element).localName === localName) return node as Element;
  }
  return undefined;
}

function clientVersion(softwareVersion: string | undefined): string {
  return (softwareVersion && SOFTWARE_VERSIONS[softwareVersion]) || '3.0.1.91394';
}

function secureEndpoint(value: string): string {
  try {
    const url = new URL(value);
    if ((isGoogleHost(value) || isAdobeHost(value)) && url.protocol === 'http:') url.protocol = 'https:';
    return url.toString().replace(/\/$/, '');
  } catch {
    return value;
  }
}

function requestHeaders(cookieHeader: string | undefined, url: string): Record<string, string> {
  return {
    'content-type': 'application/vnd.adobe.adept+xml',
    accept: '*/*',
    'user-agent': ADOBE_CLIENT_UA,
    ...(cookieHeader && isSecureGoogleHost(url) ? { cookie: cookieHeader } : {}),
  };
}

async function postAdept(
  url: string,
  body: string,
  options: FulfillOptions,
): Promise<{ status: number; text: string }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: requestHeaders(options.cookieHeader, url),
    body,
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
    redirect: 'follow',
  });
  return { status: response.status, text: await response.text() };
}

function buildAuthRequest(activation: AdeptActivation): string {
  const doc = new DOMParser().parseFromString(
    `<?xml version="1.0"?><adept:credentials xmlns:adept="${ADEPT_NS}"/>`,
    'text/xml',
  );
  const root = documentRoot(doc);
  createText(doc, root, 'user', activation.userUUID ?? '');
  createText(doc, root, 'certificate', activation.pkcs12.certificateDer.toString('base64'));
  createText(doc, root, 'licenseCertificate', activation.licenseCertificate ?? '');
  createText(doc, root, 'authenticationCertificate', activation.authenticationCertificate ?? '');
  return new XMLSerializer().serializeToString(doc);
}

function buildInitLicenseServiceRequest(activation: AdeptActivation, operatorUrl: string): string {
  const doc = new DOMParser().parseFromString(
    `<?xml version="1.0"?><adept:licenseServiceRequest xmlns:adept="${ADEPT_NS}" identity="user"/>`,
    'text/xml',
  );
  const root = documentRoot(doc);
  createText(doc, root, 'operatorURL', operatorUrl);
  addAdobeNonce(doc, root);
  createText(doc, root, 'user', activation.userUUID ?? '');
  createText(doc, root, 'signature', signAdobeNode(root, activation.pkcs12.privateKey));
  return new XMLSerializer().serializeToString(doc);
}

async function operatorAuth(
  activation: AdeptActivation,
  operatorUrl: string,
  options: FulfillOptions,
): Promise<void> {
  const authUrl = operatorUrl.replace(/\/Fulfill\/?$/, '');
  const auth = await postAdept(`${authUrl}/Auth`, buildAuthRequest(activation), options);
  if (auth.status !== 200 || auth.text.includes('<error')) {
    logger.debug(`Adobe operator auth response: ${errorFromResponse(auth.text) ?? 'unexpected response'}`);
    throw new AdeptFulfillError(`Adobe operator authentication failed (HTTP ${auth.status}).`, {
      hint: errorFromResponse(auth.text) ?? 'Check the activation and try again.',
    });
  }

  if (!activation.activationURL) return;
  const init = await postAdept(
    `${secureEndpoint(activation.activationURL)}/InitLicenseService`,
    buildInitLicenseServiceRequest(activation, authUrl),
    options,
  );
  if (init.status !== 200 || init.text.includes('<error')) {
    logger.debug(`Adobe license service response: ${errorFromResponse(init.text) ?? 'unexpected response'}`);
    throw new AdeptFulfillError(`Adobe license service initialization failed (HTTP ${init.status}).`, {
      hint: errorFromResponse(init.text) ?? 'Check the activation and try again.',
    });
  }
}

function buildFulfillRequest(acsm: Document, activation: AdeptActivation): Element {
  const doc = new DOMParser().parseFromString(
    `<?xml version="1.0"?><adept:fulfill xmlns:adept="${ADEPT_NS}"/>`,
    'text/xml',
  );
  const root = documentRoot(doc);
  createText(doc, root, 'user', activation.userUUID ?? '');
  createText(doc, root, 'device', activation.deviceUUID ?? '');
  createText(doc, root, 'deviceType', activation.deviceType ?? 'standalone');

  const acsmCopy = doc.importNode(documentRoot(acsm), true) as Element;
  const hmac = directChild(acsmCopy, 'hmac');
  if (hmac) acsmCopy.removeChild(hmac);
  root.appendChild(acsmCopy);

  const target = doc.createElementNS(ADEPT_NS, 'adept:targetDevice');
  root.appendChild(target);
  createText(doc, target, 'softwareVersion', activation.softwareVersion ?? '10.0.4');
  createText(doc, target, 'clientOS', activation.clientOS ?? os.platform());
  createText(doc, target, 'clientLocale', activation.clientLocale ?? 'en');
  createText(doc, target, 'clientVersion', clientVersion(activation.softwareVersion));
  createText(doc, target, 'deviceType', activation.deviceType ?? 'standalone');
  createText(doc, target, 'fingerprint', activation.fingerprint ?? '');

  const token = doc.createElementNS(ADEPT_NS, 'adept:activationToken');
  target.appendChild(token);
  createText(doc, token, 'user', activation.userUUID ?? '');
  createText(doc, token, 'device', activation.deviceUUID ?? '');

  createText(doc, root, 'signature', signAdobeNode(root, activation.pkcs12.privateKey));
  if (hmac) acsmCopy.appendChild(doc.importNode(hmac, true));

  return root;
}

function errorFromResponse(text: string): string | undefined {
  try {
    const doc = parseAdeptXml(text, 'Adobe fulfillment response');
    const root = documentRoot(doc);
    if (root.localName === 'error') {
      return root.getAttribute('data') || root.getAttribute('code') || 'Adobe fulfillment error';
    }
  } catch {
    // Fall through to a plain-text check.
  }
  const match = text.match(/data="([^"]+)"/);
  return match?.[1];
}

function buildRightsXml(licenseToken: Element): string {
  const doc = new DOMParser().parseFromString(
    `<?xml version="1.0"?><adept:rights xmlns:adept="${ADEPT_NS}"/>`,
    'text/xml',
  );
  const token = doc.importNode(licenseToken, true) as Element;
  if (!token.getAttribute('xmlns')) token.setAttribute('xmlns', ADEPT_NS);
  documentRoot(doc).appendChild(token);
  return new XMLSerializer().serializeToString(doc);
}

async function downloadBook(url: string, options: FulfillOptions): Promise<Uint8Array> {
  const headers = {
    accept: '*/*',
    'user-agent': DEFAULT_USER_AGENT,
    ...(options.cookieHeader && isSecureGoogleHost(url) ? { cookie: options.cookieHeader } : {}),
  };
  const response = options.fetchImpl
    ? await options.fetchImpl(url, { headers, signal: AbortSignal.timeout(options.timeoutMs ?? 10 * 60_000) })
    : await fetchWithRetry(url, {
        headers,
        timeoutMs: options.timeoutMs ?? 10 * 60_000,
        maxRetries: 2,
      });

  if (!response.ok) {
    throw new AdeptFulfillError(`Could not download the fulfilled book (HTTP ${response.status}).`);
  }

  const expected = Number.parseInt(response.headers.get('content-length') ?? '', 10) || 0;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (expected > 0 && bytes.length < expected) {
    throw new AdeptFulfillError(`Fulfilled download ended early (${bytes.length}/${expected} bytes).`);
  }
  return bytes;
}

/**
 * Fulfill an ACSM locally with the activated Adobe device.
 *
 * It signs the fulfill request, receives the license token, downloads the
 * encrypted book, and returns the rights XML. Decryption is handled by
 * `decryptAdeptEpub` / `decryptAdeptPdf`.
 */
export async function fulfillAcsm(
  acsmContent: string | Uint8Array,
  activation: AdeptActivation,
  options: FulfillOptions = {},
): Promise<FulfilledAcsm> {
  const acsmText = typeof acsmContent === 'string' ? acsmContent : new TextDecoder().decode(acsmContent);
  const acsm = parseAdeptXml(acsmText, 'ACSM file');

  const operatorUrl = secureEndpoint(elementText(acsm, 'operatorURL') ?? '');
  if (!operatorUrl) throw new AdeptFulfillError('ACSM has no <operatorURL>.');

  const request = buildFulfillRequest(acsm, activation);
  const requestXml = new XMLSerializer().serializeToString(request);
  const fulfillUrl = `${operatorUrl.replace(/\/+$/, '')}/Fulfill`;

  let response = await postAdept(fulfillUrl, requestXml, options);
  let error = errorFromResponse(response.text);

  if (error?.includes('E_ADEPT_DISTRIBUTOR_AUTH')) {
    await operatorAuth(activation, fulfillUrl, options);
    response = await postAdept(fulfillUrl, requestXml, options);
    error = errorFromResponse(response.text);
  }

  if (error?.includes('E_GOOGLE_DEVICE_LIMIT_REACHED')) {
    throw new AdeptFulfillError(
      'Google rejected this Adobe activation because the account reached its device limit.',
      {
        hint: 'Import the activation used by an existing device with `playbook activation import`, or remove an old device from your Google Play account.',
      },
    );
  }

  if (response.status !== 200 || error) {
    logger.debug(`Adobe fulfillment response: ${error ?? 'unexpected response'}`);
    throw new AdeptFulfillError(`Adobe fulfillment failed (HTTP ${response.status}).`, {
      hint: error ?? 'Adobe returned an unexpected response.',
    });
  }

  const responseDoc = parseAdeptXml(response.text, 'Adobe fulfillment response');
  const licenseToken = elements(responseDoc, ADEPT_NS, 'licenseToken')[0];
  const downloadUrl = secureEndpoint(elementText(responseDoc, 'src') ?? '');
  if (!licenseToken || !downloadUrl) {
    throw new AdeptFulfillError('Adobe fulfillment response is missing the license or download URL.');
  }

  const formatText = elements(responseDoc, DC_NS, 'format')[0]?.textContent?.trim().toLowerCase();
  const title = elements(responseDoc, DC_NS, 'title')[0]?.textContent?.trim();
  const bookBytes = await downloadBook(downloadUrl, options);
  const format = formatText?.includes('pdf')
    ? 'pdf'
    : formatText?.includes('epub')
      ? 'epub'
      : bookBytes.length >= 5 && Buffer.from(bookBytes.subarray(0, 5)).toString('ascii') === '%PDF-'
        ? 'pdf'
        : 'epub';

  return {
    format,
    bookBytes,
    rightsXml: buildRightsXml(licenseToken),
    ...(title ? { title } : {}),
    downloadUrl,
  };
}
