import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { CookieError } from '../core/errors';
import {
  cookieValue,
  getCookieHeader,
  parseCookieContent,
  sapiSidHash,
  writeNetscapeCookieFile,
} from '../utils/cookie';

const TEMP_COOKIE_FILE = path.join(import.meta.dir, 'temp_cookies_test.txt');

describe('cookie utility', () => {
  afterEach(() => {
    if (fs.existsSync(TEMP_COOKIE_FILE)) fs.unlinkSync(TEMP_COOKIE_FILE);
    delete process.env.GOOGLE_COOKIES;
    delete process.env.GOOGLE_COOKIES_PATH;
    delete process.env.PLAYBOOK_COOKIES;
  });

  it('throws CookieError if file does not exist', () => {
    expect(() => getCookieHeader('nonexistent_file.txt')).toThrow(CookieError);
  });

  it('throws CookieError if no valid cookies are found', () => {
    fs.writeFileSync(TEMP_COOKIE_FILE, '# Netscape HTTP Cookie File\n');
    expect(() => getCookieHeader(TEMP_COOKIE_FILE)).toThrow(CookieError);
  });

  it('successfully parses valid Netscape cookies', () => {
    const data = [
      '# Netscape HTTP Cookie File',
      '.google.com\tTRUE\t/\tTRUE\t2147483647\tSID\tmy_sid_value',
      '.google.com\tTRUE\t/\tTRUE\t2147483647\tHSID\tmy_hsid_value',
      'invalid_line_without_tabs',
      '.google.com\tTRUE\t/\tTRUE\t2147483647\tBAD_CHAR\tvalue_with_\xff_bad_char',
    ].join('\n');

    fs.writeFileSync(TEMP_COOKIE_FILE, data);

    const header = getCookieHeader(TEMP_COOKIE_FILE);
    expect(header).toBe('SID=my_sid_value; HSID=my_hsid_value');
  });

  it('parses a direct cookie header string', () => {
    expect(parseCookieContent('SID=abc12345; HSID=def67890')).toBe('SID=abc12345; HSID=def67890');
  });

  it('keeps HttpOnly cookies from Netscape exports', () => {
    const data = [
      '# Netscape HTTP Cookie File',
      '#HttpOnly_.google.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tsecret_sapisid',
      '.google.com\tTRUE\t/\tTRUE\t2147483647\tSID\tmy_sid_value',
    ].join('\n');

    expect(parseCookieContent(data)).toBe('SAPISID=secret_sapisid; SID=my_sid_value');
  });

  it('explains how to fix a JSON cookie export', () => {
    expect(() => parseCookieContent('[{"name":"SID","value":"x"}]')).toThrow(/JSON/);
    expect(() => parseCookieContent('[{"name":"SID","value":"x"}]')).toThrow(/Netscape/);
  });

  it('falls back to the GOOGLE_COOKIES environment variable', () => {
    process.env.GOOGLE_COOKIES = 'SID=env_sid_123; SSID=env_ssid_456';
    expect(getCookieHeader()).toBe('SID=env_sid_123; SSID=env_ssid_456');
  });

  it('prefers the PLAYBOOK_COOKIES environment variable', () => {
    process.env.PLAYBOOK_COOKIES = 'SID=playbook_sid; HSID=playbook_hsid';
    process.env.GOOGLE_COOKIES = 'SID=env_sid';
    expect(getCookieHeader()).toBe('SID=playbook_sid; HSID=playbook_hsid');
  });

  it('reads individual cookie values', () => {
    expect(cookieValue('SID=abc; HSID=def=ghi', 'SID')).toBe('abc');
    expect(cookieValue('SID=abc; HSID=def=ghi', 'HSID')).toBe('def=ghi');
    expect(cookieValue('SID=abc', 'SAPISID')).toBeUndefined();
  });

  it('builds a SAPISIDHASH authorization header', () => {
    expect(sapiSidHash('SID=abc; SAPISID=secret')).toMatch(/^SAPISIDHASH \d+_[0-9a-f]{40}$/);
    expect(sapiSidHash('SID=abc; __Secure-3PAPISID=secret')).toMatch(/^SAPISIDHASH \d+_[0-9a-f]{40}$/);
    expect(sapiSidHash('SID=abc')).toBeUndefined();
  });

  it('writes a domain-scoped Netscape cookie file', () => {
    const file = writeNetscapeCookieFile('SID=abc; HSID=def=ghi');

    try {
      const content = fs.readFileSync(file, 'utf-8');
      expect(content).toContain('.google.com\tTRUE\t/\tTRUE\t0\tSID\tabc');
      expect(content).toContain('.google.com\tTRUE\t/\tTRUE\t0\tHSID\tdef=ghi');
      if (process.platform !== 'win32') {
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      }
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
});
