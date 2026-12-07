import { describe, expect, it } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import forge from 'node-forge';
import { parseAdeptPrivateKey } from '../adept';
import { extractBookKeyFromRights, parseRightsXml } from '../adept/rights';
import { uuidToBytes, xorBytes } from '../adept/xml';

const fixtures = path.join(import.meta.dir, 'fixtures');
const keyDer = fs.readFileSync(path.join(fixtures, 'adept-test-key.der'));
const bookKey = Buffer.from('00112233445566778899aabbccddeeff', 'hex');

function encryptedKey(key: ReturnType<typeof parseAdeptPrivateKey>): string {
  const publicKey = crypto.createPublicKey(forge.pki.privateKeyToPem(key.privateKey));
  return crypto
    .publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, bookKey)
    .toString('base64');
}

describe('ADEPT rights', () => {
  it('unwraps a normal encrypted key', () => {
    const key = parseAdeptPrivateKey(keyDer);
    const rights = parseRightsXml(
      `<adept:rights xmlns:adept="http://ns.adobe.com/adept"><licenseToken>` +
        `<encryptedKey>${encryptedKey(key)}</encryptedKey>` +
        `</licenseToken></adept:rights>`,
    );

    expect(extractBookKeyFromRights(rights, key)).toEqual(bookKey);
  });

  it('does not AES-unwrap low keyType values', () => {
    const key = parseAdeptPrivateKey(keyDer);
    const rights = parseRightsXml(
      `<adept:rights xmlns:adept="http://ns.adobe.com/adept"><licenseToken>` +
        `<encryptedKey keyType="0">${encryptedKey(key)}</encryptedKey>` +
        `</licenseToken></adept:rights>`,
    );

    expect(extractBookKeyFromRights(rights, key)).toEqual(bookKey);
  });

  it('unwraps keyType > 2 with the UUID XOR IV', () => {
    const key = parseAdeptPrivateKey(keyDer);
    const resource = '11111111-1111-1111-1111-111111111111';
    const device = '22222222-2222-2222-2222-222222222222';
    const fulfillment = '33333333-3333-3333-3333-333333333333';

    const keyType = '3';
    const digest = crypto.createHash('sha256').update(keyType).digest();
    const remainder = Number.parseInt(keyType, 10) % 16;
    const aesKey = Buffer.concat([
      digest.subarray(remainder * 2, remainder * 2 + (16 - remainder)),
      digest.subarray(remainder, remainder * 2),
    ]);
    const iv = xorBytes(uuidToBytes(resource), uuidToBytes(device), uuidToBytes(fulfillment));
    const cipher = crypto.createCipheriv('aes-128-cbc', aesKey, iv);
    const wrapped = Buffer.concat([
      cipher.update(Buffer.from(encryptedKey(key), 'base64')),
      cipher.final(),
    ]).toString('base64');

    const rights = parseRightsXml(
      `<adept:rights xmlns:adept="http://ns.adobe.com/adept"><licenseToken>` +
        `<resource>urn:uuid:${resource}</resource>` +
        `<device>urn:uuid:${device}</device>` +
        `<fulfillment>${fulfillment}</fulfillment>` +
        `<encryptedKey keyType="${keyType}">${wrapped}</encryptedKey>` +
        `</licenseToken></adept:rights>`,
    );

    expect(extractBookKeyFromRights(rights, key)).toEqual(bookKey);
  });
});
