import { DOMParser, type Document, type Element } from '@xmldom/xmldom';
import { AdeptError } from './errors';

export function parseAdeptXml(content: string, source: string): Document {
  const errors: string[] = [];
  const doc = new DOMParser({
    errorHandler: (level, message) => {
      if (level !== 'warning') errors.push(message);
    },
  }).parseFromString(content, 'text/xml');

  if (errors.length > 0 || !doc.documentElement) {
    throw new AdeptError(`Invalid Adobe XML in ${source}.`, { cause: errors.join('\n') });
  }
  return doc;
}

export function nodeList<T extends Element>(list: ArrayLike<T>): T[] {
  return Array.from(list);
}

export function elements(doc: Document, namespace: string, localName: string): Element[] {
  const namespaced = doc.getElementsByTagNameNS(namespace, localName);
  if (namespaced.length > 0) return nodeList(namespaced);
  return nodeList(doc.getElementsByTagName(localName));
}

export function elementText(doc: Document, localName: string, namespace?: string): string | undefined {
  const list = nodeList(doc.getElementsByTagNameNS(namespace ?? '*', localName));
  const fallback = list.length > 0 ? list : nodeList(doc.getElementsByTagName(localName));
  return fallback[0]?.textContent?.trim() || undefined;
}

/** Turn `urn:uuid:xxxxxxxx-....` into its 16 raw bytes. */
export function uuidToBytes(value: string | undefined): Buffer {
  // Fulfillment IDs look like `<uuid>-00000033`; only the UUID part matters.
  const normalized = (value?.trim().replace(/^urn:uuid:/i, '') ?? '').slice(0, 36);
  const compact = normalized.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(compact)) {
    throw new AdeptError(`Invalid Adobe UUID: ${value ?? '(missing)'}`);
  }
  return Buffer.from(compact, 'hex');
}

export function xorBytes(...values: Buffer[]): Buffer {
  if (values.length === 0) return Buffer.alloc(0);
  const result = Buffer.alloc(values[0].length);
  for (let index = 0; index < result.length; index++) {
    result[index] = values.reduce((value, buffer) => value ^ (buffer[index] ?? 0), 0);
  }
  return result;
}
