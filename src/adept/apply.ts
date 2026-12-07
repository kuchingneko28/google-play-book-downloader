import { deflateRawSync } from 'node:zlib';
import { unzipSync, zipSync } from 'fflate';
import { PDFDict, PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import { AdeptError } from './errors';
import { safeZipName } from './zip';

/**
 * Add `META-INF/rights.xml` to an encrypted ADEPT EPUB and repack it so
 * `mimetype` remains the first, uncompressed entry.
 */
export function addRightsToEpub(bookBytes: Uint8Array, rightsXml: string): Uint8Array {
  let zip: Record<string, Uint8Array>;
  try {
    zip = unzipSync(bookBytes);
  } catch (error) {
    throw new AdeptError('Could not open the fulfilled EPUB archive.', { cause: error });
  }

  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  for (const [name, data] of Object.entries(zip)) {
    if (!safeZipName(name)) continue;
    files[name] = [data, { level: 6 }];
  }
  files['META-INF/rights.xml'] = [new TextEncoder().encode(rightsXml), { level: 6 }];

  const mimetype = files.mimetype;
  if (!mimetype) throw new AdeptError('The fulfilled EPUB is missing its mimetype entry.');
  delete files.mimetype;
  return zipSync({ mimetype: [mimetype[0], { level: 0 }], ...files }, { level: 6 });
}

/**
 * Put the Adobe license token into the PDF's `EBX_HANDLER` object as a
 * raw-deflated, base64 `ADEPT_LICENSE` string.
 */
export async function addRightsToPdf(bookBytes: Uint8Array, rightsXml: string): Promise<Uint8Array> {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bookBytes, { ignoreEncryption: true, updateMetadata: false });
  } catch (error) {
    throw new AdeptError('Could not parse the fulfilled PDF.', { cause: error });
  }

  let ebx: PDFDict | undefined;
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && object.get(PDFName.of('Filter'))?.toString() === '/EBX_HANDLER') {
      ebx = object;
      break;
    }
  }
  if (!ebx) throw new AdeptError('The fulfilled PDF has no EBX_HANDLER object.');

  const license = deflateRawSync(Buffer.from(rightsXml, 'utf8')).toString('base64');
  ebx.set(PDFName.of('ADEPT_LICENSE'), PDFHexString.of(Buffer.from(license, 'utf8').toString('hex')));

  return new Uint8Array(await pdf.save({ useObjectStreams: false, updateFieldAppearances: false }));
}
