import type { Document, Element } from '@xmldom/xmldom';
import { ADEPT_NS } from './constants';

const GREGORIAN_EPOCH_MS = 62_167_219_200_000n;

function appendText(doc: Document, parent: Element, name: string, value: string): void {
  const element = doc.createElementNS(ADEPT_NS, `adept:${name}`);
  element.appendChild(doc.createTextNode(value));
  parent.appendChild(element);
}

/**
 * Adobe nonce: 8-byte little-endian Gregorian timestamp in milliseconds,
 * followed by a 32-bit counter. Keeping this as one BigInt avoids losing the
 * carry into the high word when the low 32 bits wrap.
 */
export function adobeNonce(now = Date.now()): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64LE(BigInt(now) + GREGORIAN_EPOCH_MS, 0);
  nonce.writeUInt32LE(0, 8);
  return nonce;
}

/** Add Adobe's nonce and ten-minute expiration window to an XML element. */
export function addAdobeNonce(doc: Document, root: Element, now = Date.now()): void {
  appendText(doc, root, 'nonce', adobeNonce(now).toString('base64'));
  appendText(doc, root, 'expiration', new Date(now + 10 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'));
}
