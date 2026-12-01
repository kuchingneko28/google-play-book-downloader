/** Image metadata helpers used for page sizing and high-resolution URL upgrades. */

export type ImageKind = 'png' | 'jpeg';

export interface ImageInfo {
  kind: ImageKind;
  width: number;
  height: number;
  dpiX?: number;
  dpiY?: number;
}

export const DEFAULT_PAGE_DPI = 180;
export const MIN_PAGE_DPI = 150;
export const MAX_PAGE_DPI = 300;

/**
 * Convert pixels into PDF points at a sensible physical resolution.
 * Google's page scans carry 180 DPI metadata; clamping avoids absurd page
 * sizes when a file has missing or bogus density information.
 */
export function pageSizeInPoints(
  width: number,
  height: number,
  dpi = DEFAULT_PAGE_DPI,
): { width: number; height: number } {
  const safeDpi = Math.min(MAX_PAGE_DPI, Math.max(MIN_PAGE_DPI, dpi));
  return { width: (width * 72) / safeDpi, height: (height * 72) / safeDpi };
}

function parsePng(data: Buffer): ImageInfo | null {
  if (data.length < 24) return null;
  if (data[0] !== 0x89 || data[1] !== 0x50 || data[2] !== 0x4e || data[3] !== 0x47) return null;

  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  let dpiX: number | undefined;
  let dpiY: number | undefined;

  let offset = 8;
  while (offset + 12 <= data.length) {
    const length = data.readUInt32BE(offset);
    if (length > data.length) break;

    const type = data.toString('ascii', offset + 4, offset + 8);
    if (type === 'pHYs' && length >= 9 && offset + 8 + length <= data.length) {
      const pixelsPerMeterX = data.readUInt32BE(offset + 8);
      const pixelsPerMeterY = data.readUInt32BE(offset + 12);
      const unit = data[offset + 16];
      if (unit === 1) {
        dpiX = Math.round(pixelsPerMeterX * 0.0254);
        dpiY = Math.round(pixelsPerMeterY * 0.0254);
      }
    }
    if (type === 'IDAT' || type === 'IEND') break;

    offset += 12 + length;
  }

  return { kind: 'png', width, height, dpiX, dpiY };
}

function parseJpeg(data: Buffer): ImageInfo | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;

  let dpiX: number | undefined;
  let dpiY: number | undefined;
  let offset = 2;

  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) {
      offset++;
      continue;
    }

    let marker = data[offset + 1];
    while (marker === 0xff) {
      offset++;
      marker = data[offset + 1];
    }

    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    const length = data.readUInt16BE(offset + 2);
    if (length < 2) break;

    if (marker === 0xe0 && length >= 16) {
      const start = offset + 4;
      if (data.toString('ascii', start, start + 5) === 'JFIF\0') {
        const units = data[start + 7];
        const xDensity = data.readUInt16BE(start + 8);
        const yDensity = data.readUInt16BE(start + 10);
        if (units === 1) {
          dpiX = xDensity;
          dpiY = yDensity;
        } else if (units === 2) {
          dpiX = Math.round(xDensity * 2.54);
          dpiY = Math.round(yDensity * 2.54);
        }
      }
    }

    const isStartOfFrame = [
      0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
    ].includes(marker);
    if (isStartOfFrame && offset + 9 <= data.length) {
      return {
        kind: 'jpeg',
        width: data.readUInt16BE(offset + 7),
        height: data.readUInt16BE(offset + 5),
        dpiX,
        dpiY,
      };
    }

    offset += 2 + length;
  }

  return null;
}

/** Reads dimensions and (when present) DPI from a PNG or JPEG buffer. */
export function imageInfo(data: Buffer): ImageInfo | null {
  return parsePng(data) ?? parseJpeg(data);
}

/**
 * Ask Google for the largest rendition of a Play Books image.
 * `zoom=3` is the reader's full-resolution tier; `w`/`h` unlock the original
 * artwork instead of the small thumbnail served without them.
 */
export function upgradeGoogleImageUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }

  if (url.hostname !== 'books.google.com' && url.hostname !== 'play.google.com') return raw;
  if (!url.pathname.includes('/books/content')) return raw;
  if (!url.searchParams.has('img') && !url.searchParams.has('pg')) return raw;

  url.searchParams.set('img', '1');
  url.searchParams.set('zoom', '3');
  url.searchParams.set('w', '10000');
  url.searchParams.set('h', '10000');
  return url.toString();
}
