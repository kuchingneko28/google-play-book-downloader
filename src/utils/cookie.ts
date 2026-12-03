import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { CookieError } from '../core/errors';

export interface CookieSource {
  kind: 'inline' | 'file';
  value: string;
}

/**
 * Work out where cookies should come from: an explicit flag, the
 * `PLAYBOOK_COOKIES` environment variable, a raw `GOOGLE_COOKIES` header, or
 * the default `./cookies.txt`.
 */
export function resolveCookieSource(input?: string): CookieSource {
  const explicit = input ?? process.env.PLAYBOOK_COOKIES;

  if (explicit) {
    if (fs.existsSync(explicit)) return { kind: 'file', value: explicit };
    if (explicit.includes('=')) return { kind: 'inline', value: explicit };
    return { kind: 'file', value: explicit };
  }

  if (process.env.GOOGLE_COOKIES) {
    return { kind: 'inline', value: process.env.GOOGLE_COOKIES };
  }

  return { kind: 'file', value: process.env.GOOGLE_COOKIES_PATH || './cookies.txt' };
}

/** Parses raw Netscape cookie text or a cookie header string into a clean header. */
export function parseCookieContent(content: string): string {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new CookieError('Cookie content is empty.');
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    throw new CookieError('Cookie content looks like JSON, not a Netscape cookie file.', {
      code: 'COOKIE_FORMAT',
      hint: 'In Cookie-Editor choose Export → Netscape, or paste a raw "SID=...; HSID=..." header.',
    });
  }

  // Already a standard "key=value; key2=value2" header.
  if (!trimmed.includes('\t') && trimmed.includes('=')) {
    const validPairs = trimmed
      .split(';')
      .map((pair) => pair.trim())
      .filter((pair) => {
        const [name, ...valueParts] = pair.split('=');
        const value = valueParts.join('=');
        return name && value && /^[\x20-\x3A\x3C-\x7E]+$/.test(name) && /^[\x20-\x3A\x3C-\x7E]+$/.test(value);
      });

    if (validPairs.length > 0) {
      return validPairs.join('; ');
    }
  }

  // Otherwise treat it as Netscape's tab-delimited format.
  const cookies = content
    .split(/\r?\n/)
    .flatMap((line) => {
      const trimmedLine = line.trim();
      if (!trimmedLine) return [];
      // HttpOnly cookies are exported as `#HttpOnly_.domain.com`; keep them.
      if (trimmedLine.startsWith('#HttpOnly_')) return [trimmedLine.slice('#HttpOnly_'.length)];
      if (trimmedLine.startsWith('#')) return [];
      return [trimmedLine];
    })
    .filter((line) => line.split('\t').length >= 7)
    .map((line) => {
      const parts = line.split('\t');
      const name = parts[5]?.trim();
      const value = parts[6]?.trim();

      if (
        !name ||
        !value ||
        !/^[\x20-\x3A\x3C-\x7E]+$/.test(name) ||
        !/^[\x20-\x3A\x3C-\x7E]+$/.test(value)
      ) {
        return null;
      }

      return `${name}=${value}`;
    })
    .filter((cookie): cookie is string => cookie !== null);

  if (cookies.length === 0) {
    throw new CookieError('No valid cookies found. Please check your cookies file format or header string.');
  }

  return cookies.join('; ');
}

/** Loads cookies from an explicit source or the environment/default file. */
export function getCookieHeader(cookiePathOrString?: string): string {
  const source = resolveCookieSource(cookiePathOrString);

  if (source.kind === 'inline') {
    return parseCookieContent(source.value);
  }

  if (!fs.existsSync(source.value)) {
    throw new CookieError(`Cookies file not found at: ${source.value}.`, {
      hint: 'Export your Play Books cookies to cookies.txt, pass --cookies, or set GOOGLE_COOKIES.',
    });
  }

  return parseCookieContent(fs.readFileSync(source.value, 'utf-8'));
}

/** Read a single value from a `name=value; name2=value2` cookie header. */
export function cookieValue(cookieHeader: string, name: string): string | undefined {
  for (const part of cookieHeader.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return undefined;
}

/**
 * Google web APIs accept a `SAPISIDHASH` header instead of an OAuth token.
 * It is `SAPISIDHASH <seconds>_<sha1(seconds + " " + SAPISID + " " + origin)>`.
 */
export function sapiSidHash(cookieHeader: string, origin = 'https://play.google.com'): string | undefined {
  const sapiSid =
    cookieValue(cookieHeader, 'SAPISID') ||
    cookieValue(cookieHeader, '__Secure-3PAPISID') ||
    cookieValue(cookieHeader, '__Secure-1PAPISID');

  if (!sapiSid) return undefined;

  const timestamp = Math.floor(Date.now() / 1000);
  const digest = crypto.createHash('sha1').update(`${timestamp} ${sapiSid} ${origin}`).digest('hex');
  return `SAPISIDHASH ${timestamp}_${digest}`;
}

/**
 * Write a temporary Netscape cookie file scoped to `.google.com`.
 * Used by the libcurl LD_PRELOAD hook for `acsmdownloader`.
 */
export function writeNetscapeCookieFile(cookieHeader: string): string {
  const lines = ['# Netscape HTTP Cookie File'];

  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    const value = rest.join('=');
    if (!name || !value) continue;

    const cleanName = name.replace(/[\t\r\n]/g, '');
    const cleanValue = value.replace(/[\t\r\n]/g, '');
    lines.push(`.google.com\tTRUE\t/\tTRUE\t0\t${cleanName}\t${cleanValue}`);
  }

  const file = path.join(os.tmpdir(), `playbook-cookies-${crypto.randomUUID()}.txt`);
  fs.writeFileSync(file, lines.join('\n') + '\n', { encoding: 'utf-8', mode: 0o600 });
  if (process.platform !== 'win32') fs.chmodSync(file, 0o600);
  return file;
}
