import crypto from 'node:crypto';
import forge from 'node-forge';
import type { Element, Node } from '@xmldom/xmldom';
import { ADEPT_NS } from './constants';

const ASN_NS_TAG = 1;
const ASN_CHILD = 2;
const ASN_END_TAG = 3;
const ASN_TEXT = 4;
const ASN_ATTRIBUTE = 5;

function appendTag(hash: crypto.Hash, tag: number): void {
  hash.update(Buffer.from([tag]));
}

function appendString(hash: crypto.Hash, value: string): void {
  const bytes = Buffer.from(value, 'utf8');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(bytes.length);
  hash.update(length);
  hash.update(bytes);
}

/**
 * Adobe's custom XML hash. This is not XML C14N; it is a small binary
 * serialization of the element tree. Namespace declarations are collected
 * before hashing and are not themselves emitted as attributes.
 */
function hashNode(node: Node, hash: crypto.Hash, inherited: Map<string, string>): void {
  if (node.nodeType === 3) {
    const text = (node.nodeValue ?? '').trim();
    if (text.length > 0) {
      appendTag(hash, ASN_TEXT);
      appendString(hash, text);
    }
    return;
  }

  if (node.nodeType !== 1) return;
  const element = node as Element;
  if (
    element.namespaceURI === ADEPT_NS &&
    (element.localName === 'hmac' || element.localName === 'signature')
  ) {
    return;
  }

  const namespaces = new Map(inherited);
  for (let index = 0; index < element.attributes.length; index++) {
    const attribute = element.attributes[index];
    if (!attribute.name.startsWith('xmlns')) continue;
    const name = attribute.name.includes(':') ? attribute.name.split(':').pop()! : 'GENERICNS';
    namespaces.set(name, attribute.value);
  }

  let name = element.nodeName;
  const colon = name.indexOf(':');
  if (colon >= 0) {
    const prefix = name.slice(0, colon);
    appendTag(hash, ASN_NS_TAG);
    appendString(hash, namespaces.get(prefix) ?? '');
    name = name.slice(colon + 1);
  } else if (namespaces.has('GENERICNS')) {
    appendTag(hash, ASN_NS_TAG);
    appendString(hash, namespaces.get('GENERICNS')!);
  }
  appendString(hash, name);

  const attributes: string[] = [];
  for (let index = 0; index < element.attributes.length; index++) {
    const attribute = element.attributes[index];
    if (!attribute.name.startsWith('xmlns')) attributes.push(attribute.name);
  }
  attributes.sort();

  for (const attribute of attributes) {
    appendTag(hash, ASN_ATTRIBUTE);
    appendString(hash, '');
    appendString(hash, attribute);
    appendString(hash, element.getAttribute(attribute) ?? '');
  }

  appendTag(hash, ASN_CHILD);
  for (let index = 0; index < element.childNodes.length; index++) {
    hashNode(element.childNodes[index], hash, namespaces);
  }
  appendTag(hash, ASN_END_TAG);
}

function hashAdobeNode(node: Node): Buffer {
  const hash = crypto.createHash('sha1');
  hashNode(node, hash, new Map());
  return hash.digest();
}

/**
 * Sign an Adobe XML node with the PKCS#12 RSA key. Adobe uses PKCS#1 v1.5
 * type-1 padding over the SHA-1 digest, then base64.
 */
export function signAdobeNode(node: Node, privateKey: forge.pki.rsa.PrivateKey): string {
  const digest = hashAdobeNode(node);
  const modulusBytes = Math.ceil(privateKey.n.bitLength() / 8);
  const paddingLength = modulusBytes - 3 - digest.length;
  if (paddingLength < 8) throw new Error('RSA key is too small for the Adobe signature.');

  const padded = Buffer.concat([
    Buffer.from([0x00, 0x01]),
    Buffer.alloc(paddingLength, 0xff),
    Buffer.from([0x00]),
    digest,
  ]);

  const message = new forge.jsbn.BigInteger(padded.toString('hex'), 16);
  const signature = message.modPow(privateKey.d, privateKey.n);
  const hex = signature.toString(16).padStart(modulusBytes * 2, '0');
  return Buffer.from(hex, 'hex').toString('base64');
}
