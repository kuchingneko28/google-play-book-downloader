import { describe, expect, it } from 'bun:test';
import { imageInfo, pageSizeInPoints, upgradeGoogleImageUrl } from '../utils/image';

function pngChunk(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length, 0);
  header.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  return Buffer.concat([header, data, crc]);
}

function makePng(width: number, height: number, dpi?: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // truecolour

  const chunks = [signature, pngChunk('IHDR', ihdrData)];

  if (dpi) {
    const pixelsPerMeter = Math.round(dpi / 0.0254);
    const physData = Buffer.alloc(9);
    physData.writeUInt32BE(pixelsPerMeter, 0);
    physData.writeUInt32BE(pixelsPerMeter, 4);
    physData[8] = 1; // metre
    chunks.push(pngChunk('pHYs', physData));
  }

  chunks.push(pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

function makeJpeg(width: number, height: number, dpi?: number): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];

  if (dpi) {
    const app0 = Buffer.alloc(18);
    app0[0] = 0xff;
    app0[1] = 0xe0;
    app0.writeUInt16BE(16, 2);
    app0.write('JFIF\0', 4, 'ascii');
    app0[11] = 1; // units: DPI
    app0.writeUInt16BE(dpi, 12);
    app0.writeUInt16BE(dpi, 14);
    parts.push(app0);
  }

  const sof = Buffer.alloc(19);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3;
  parts.push(sof, Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

describe('imageInfo', () => {
  it('reads PNG dimensions and DPI', () => {
    expect(imageInfo(makePng(2500, 1875, 180))).toEqual({
      kind: 'png',
      width: 2500,
      height: 1875,
      dpiX: 180,
      dpiY: 180,
    });
  });

  it('reads JPEG dimensions and JFIF DPI', () => {
    expect(imageInfo(makeJpeg(2500, 1875, 180))).toEqual({
      kind: 'jpeg',
      width: 2500,
      height: 1875,
      dpiX: 180,
      dpiY: 180,
    });
  });

  it('returns null for unknown data', () => {
    expect(imageInfo(Buffer.from('not an image'))).toBeNull();
  });
});

describe('pageSizeInPoints', () => {
  it('uses the scan DPI instead of treating pixels as points', () => {
    expect(pageSizeInPoints(2500, 1875, 180)).toEqual({ width: 1000, height: 750 });
  });

  it('clamps missing or bogus DPI values', () => {
    expect(pageSizeInPoints(2500, 1875, 10)).toEqual({ width: 1200, height: 900 });
    expect(pageSizeInPoints(2500, 1875, 1000)).toEqual({ width: 600, height: 450 });
    expect(pageSizeInPoints(2500, 1875)).toEqual({ width: 1000, height: 750 });
  });
});

describe('upgradeGoogleImageUrl', () => {
  it('asks for the full-resolution Google Books rendition', () => {
    const upgraded = new URL(
      upgradeGoogleImageUrl('https://books.google.com/books/content?id=abc&pg=PA1&img=1&zoom=1&sig=sig'),
    );

    expect(upgraded.searchParams.get('zoom')).toBe('3');
    expect(upgraded.searchParams.get('w')).toBe('10000');
    expect(upgraded.searchParams.get('h')).toBe('10000');
    expect(upgraded.searchParams.get('img')).toBe('1');
  });

  it('leaves non-Google image URLs alone', () => {
    const url = 'https://example.com/illustration.png';
    expect(upgradeGoogleImageUrl(url)).toBe(url);
  });

  it('leaves signed googleusercontent URLs alone', () => {
    const url = 'https://lh3.googleusercontent.com/books/cover=s1024';
    expect(upgradeGoogleImageUrl(url)).toBe(url);
  });
});
