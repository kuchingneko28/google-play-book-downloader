import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CookieError } from '../core/errors';
import { logger } from '../ui';
import {
  importBrowserCookies,
  loadAuthMetadata,
  saveAuthMetadata,
  type BrowserId,
  type ImportedBrowserCookies,
} from './browser-cookie';
import { ensureDirectory, playbookCookiesPath } from './home';

export interface CookieSource {
  kind: 'inline' | 'file';
  value: string;
}

/**
 * Work out where cookies should come from: an explicit flag, the
 * `PLAYBOOK_COOKIES` environment variable, a raw `GOOGLE_COOKIES` header, a
 * managed cookie file imported by `playbook auth`, or the legacy
 * `./cookies.txt` in the current directory.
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

  if (process.env.GOOGLE_COOKIES_PATH) {
    return { kind: 'file', value: process.env.GOOGLE_COOKIES_PATH };
  }

  const managed = playbookCookiesPath();
  if (fs.existsSync(managed)) return { kind: 'file', value: managed };

  return { kind: 'file', value: './cookies.txt' };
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
      const domain = parts[0]?.replace(/^\./, '').trim().toLowerCase() ?? '';
      const name = parts[5]?.trim();
      const value = parts[6]?.trim();

      if (
        !name ||
        !value ||
        !(domain === 'google.com' || domain.endsWith('.google.com')) ||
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
      hint: 'Run `playbook auth` to import cookies from your browser, pass --cookies, or set GOOGLE_COOKIES.',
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

/** Google's library API needs one of the SAPISID variants. */
export function hasGoogleAuthCookies(cookieHeader: string): boolean {
  return Boolean(
    cookieValue(cookieHeader, 'SAPISID') ||
    cookieValue(cookieHeader, '__Secure-3PAPISID') ||
    cookieValue(cookieHeader, '__Secure-1PAPISID'),
  );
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

/** Write a Netscape cookie file that external tools can read. */
export function writeCookieFile(cookieHeader: string, filePath: string): string {
  const lines = ['# Netscape HTTP Cookie File'];

  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    const value = rest.join('=');
    if (!name || !value) continue;

    const cleanName = name.replace(/[\t\r\n]/g, '');
    const cleanValue = value.replace(/[\t\r\n]/g, '');
    lines.push(`.google.com\tTRUE\t/\tTRUE\t0\t${cleanName}\t${cleanValue}`);
  }

  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, lines.join('\n') + '\n', { encoding: 'utf-8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Best-effort on filesystems that do not support chmod.
    }
  }
  return filePath;
}

/** Persist cookies in the managed playbook home. */
export function saveManagedCookies(cookieHeader: string): string {
  return writeCookieFile(cookieHeader, playbookCookiesPath());
}

export interface EnsureCookieOptions {
  /** Set to false to disable browser import (e.g. for tests). */
  autoImport?: boolean;
  /** Re-import managed cookies after this many milliseconds. */
  refreshAfterMs?: number;
}

const DEFAULT_REFRESH_MS = 12 * 60 * 60 * 1000;

function refreshMs(): number {
  const hours = Number.parseInt(process.env.PLAYBOOK_COOKIE_REFRESH_HOURS ?? '', 10);
  if (Number.isFinite(hours) && hours >= 0) return hours * 60 * 60 * 1000;
  return DEFAULT_REFRESH_MS;
}

function autoImportAllowed(input?: string): boolean {
  if (process.env.PLAYBOOK_NO_BROWSER_COOKIES === '1') return false;
  return (
    !input && !process.env.PLAYBOOK_COOKIES && !process.env.GOOGLE_COOKIES && !process.env.GOOGLE_COOKIES_PATH
  );
}

function preferredBrowser(): { browsers?: BrowserId[]; profile?: string } {
  const metadata = loadAuthMetadata();
  if (!metadata) return {};
  return { browsers: [metadata.browser], ...(metadata.profile ? { profile: metadata.profile } : {}) };
}

function persistImported(result: ImportedBrowserCookies): string {
  saveManagedCookies(result.header);
  saveAuthMetadata({
    browser: result.browser,
    ...(result.profile ? { profile: result.profile } : {}),
    importedAt: new Date().toISOString(),
  });
  logger.info(
    `Imported Google cookies from ${result.browser}${result.profile ? ` (${result.profile})` : ''}.`,
  );
  return result.header;
}

async function refreshManagedCookies(): Promise<string | null> {
  const preferred = preferredBrowser();
  const first = await importBrowserCookies(preferred);
  if (first) return persistImported(first);

  // The remembered browser/profile may no longer be signed in; try any.
  if (preferred.browsers) {
    const fallback = await importBrowserCookies();
    if (fallback) return persistImported(fallback);
  }

  return null;
}

/**
 * Resolve cookies for a command, importing them from a local browser when
 * nothing was explicitly configured. Managed cookies are refreshed after a
 * while so an expired session does not require manual export every time.
 */
export async function ensureCookieHeader(input?: string, options: EnsureCookieOptions = {}): Promise<string> {
  const autoImport = options.autoImport ?? autoImportAllowed(input);
  const managed = path.resolve(playbookCookiesPath());
  const source = resolveCookieSource(input);
  const usingManaged = source.kind === 'file' && path.resolve(source.value) === managed;

  if (autoImport && usingManaged && fs.existsSync(source.value)) {
    const age = Date.now() - fs.statSync(source.value).mtimeMs;
    if (age >= (options.refreshAfterMs ?? refreshMs())) {
      const refreshed = await refreshManagedCookies();
      if (refreshed) return refreshed;
    }
  }

  try {
    return getCookieHeader(input);
  } catch (error) {
    if (!autoImport || !(error instanceof CookieError)) throw error;

    // Never silently replace an explicit file that exists but is malformed.
    if (source.kind === 'file' && path.resolve(source.value) !== managed && fs.existsSync(source.value)) {
      throw error;
    }

    const imported = await refreshManagedCookies();
    if (imported) return imported;

    throw new CookieError('No Google cookies were found.', {
      code: 'COOKIE_MISSING',
      hint: 'Run `playbook auth` to import cookies from your browser, or pass --cookies / set GOOGLE_COOKIES.',
    });
  }
}
