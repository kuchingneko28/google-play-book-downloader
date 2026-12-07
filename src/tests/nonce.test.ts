import { describe, expect, it } from 'bun:test';
import { adobeNonce } from '../adept/nonce';

const GREGORIAN_EPOCH_MS = 62_167_219_200_000n;

describe('Adobe nonce', () => {
  it('writes a full 64-bit Gregorian timestamp', () => {
    const now = Date.UTC(2026, 11, 21, 12, 0, 0);
    const nonce = adobeNonce(now);

    expect(nonce.length).toBe(12);
    expect(nonce.readBigUInt64LE(0)).toBe(BigInt(now) + GREGORIAN_EPOCH_MS);
    expect(nonce.readUInt32LE(8)).toBe(0);
  });

  it('keeps the carry bit at the low-word boundary', () => {
    // Pick a timestamp whose low 32 bits overflow the starting constant.
    const now = 0x1_0000_0000 - 0x6f046000 + 1234;
    const value = BigInt(now) + GREGORIAN_EPOCH_MS;
    const nonce = adobeNonce(now);

    expect(nonce.readBigUInt64LE(0)).toBe(value);
    expect(nonce.readUInt32LE(4)).toBe(Number((value >> 32n) & 0xffffffffn));
  });
});
