import fs from 'node:fs';
import path from 'node:path';
import { getCookies, toCookieHeader, type BrowserName, type Cookie } from '@steipete/sweet-cookie';
import { AppError, logger } from '../ui';
import { playbookAuthMetadataPath, ensureDirectory } from './home';

export type BrowserId = 'chrome' | 'edge' | 'firefox' | 'safari' | 'brave' | 'chromium';

export interface BrowserCookieOptions {
  browsers?: BrowserId[];
  profile?: string;
  timeoutMs?: number;
}

export interface ImportedBrowserCookies {
  header: string;
  browser: BrowserId;
  profile?: string;
  warnings: string[];
}

export interface AuthMetadata {
  browser: BrowserId;
  profile?: string;
  importedAt: string;
}

const GOOGLE_ORIGINS = [
  'https://play.google.com',
  'https://accounts.google.com',
  'https://www.google.com',
  'https://books.google.com',
  'https://playbooks-pa.clients6.google.com',
];

const AUTH_COOKIE_NAMES = new Set(['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID']);

const DEFAULT_ORDER: BrowserId[] = ['chrome', 'edge', 'firefox', 'safari'];

const BROWSER_ALIASES: Record<string, BrowserId> = {
  chrome: 'chrome',
  googlechrome: 'chrome',
  edge: 'edge',
  msedge: 'edge',
  firefox: 'firefox',
  ff: 'firefox',
  safari: 'safari',
  brave: 'brave',
  bravebrowser: 'brave',
  chromium: 'chromium',
};

/** Parse `--browser chrome,firefox` or `PLAYBOOK_BROWSER=brave`. */
export function parseBrowserList(input?: string): BrowserId[] {
  if (!input?.trim()) return DEFAULT_ORDER;

  const browsers = input
    .split(/[,\s]+/)
    .map((value) => BROWSER_ALIASES[value.trim().toLowerCase()])
    .filter((value): value is BrowserId => Boolean(value));

  return browsers.length > 0 ? [...new Set(browsers)] : DEFAULT_ORDER;
}

/** Strict parser for CLI flags; unknown browser names are an error. */
export function assertBrowserList(input?: string): BrowserId[] {
  if (!input?.trim()) return DEFAULT_ORDER;
  const tokens = input.split(/[,\s]+/).filter(Boolean);
  const invalid = tokens.filter((token) => !BROWSER_ALIASES[token.toLowerCase()]);
  if (invalid.length > 0) {
    throw new AppError(`Unknown browser: ${invalid.join(', ')}`, {
      code: 'INVALID_BROWSER',
      hint: 'Use chrome, edge, firefox, safari, brave, or chromium.',
    });
  }
  return [...new Set(tokens.map((token) => BROWSER_ALIASES[token.toLowerCase()]))];
}

function backendFor(browser: BrowserId): {
  name: BrowserName;
  chromiumBrowser?: 'chrome' | 'brave' | 'chromium';
} {
  if (browser === 'brave') return { name: 'chrome', chromiumBrowser: 'brave' };
  if (browser === 'chromium') return { name: 'chrome', chromiumBrowser: 'chromium' };
  return { name: browser };
}

function profileOptions(browser: BrowserId, profile: string): Record<string, string> {
  if (browser === 'edge') return { edgeProfile: profile };
  if (browser === 'firefox') return { firefoxProfile: profile };
  return { chromeProfile: profile };
}

function hasAuthCookie(cookies: Cookie[]): boolean {
  return cookies.some((cookie) => AUTH_COOKIE_NAMES.has(cookie.name) && cookie.value);
}

/**
 * Read Google cookies from a locally installed browser.
 *
 * Browsers are tried in order and the first one with an authenticated Google
 * session wins. Nothing is written here; callers decide whether to persist the
 * header. Cookie values never appear in logs.
 */
export async function importBrowserCookies(
  options: BrowserCookieOptions = {},
): Promise<ImportedBrowserCookies | null> {
  const browsers =
    options.browsers && options.browsers.length > 0
      ? options.browsers
      : parseBrowserList(process.env.PLAYBOOK_BROWSER);

  for (const browser of browsers) {
    if (browser === 'safari' && process.platform !== 'darwin') continue;

    const backend = backendFor(browser);
    try {
      const result = await getCookies({
        url: 'https://play.google.com/books',
        origins: GOOGLE_ORIGINS,
        browsers: [backend.name],
        ...(backend.chromiumBrowser ? { chromiumBrowser: backend.chromiumBrowser } : {}),
        ...(options.profile ? profileOptions(browser, options.profile) : {}),
        mode: 'first',
        timeoutMs: options.timeoutMs ?? 5_000,
      });

      if (result.warnings.length > 0) {
        logger.debug(`Browser cookie warnings (${browser}): ${result.warnings.join('; ')}`);
      }

      if (result.cookies.length === 0 || !hasAuthCookie(result.cookies)) {
        logger.debug(`No signed-in Google cookies found in ${browser}.`);
        continue;
      }

      return {
        header: toCookieHeader(result.cookies, { dedupeByName: true }),
        browser,
        ...(options.profile ? { profile: options.profile } : {}),
        warnings: result.warnings,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.debug(`Could not read ${browser} cookies: ${message}`);
    }
  }

  return null;
}

export function loadAuthMetadata(): AuthMetadata | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(playbookAuthMetadataPath(), 'utf-8')) as Partial<AuthMetadata>;
    if (!parsed.browser || !(parsed.browser in BROWSER_ALIASES)) return null;
    return {
      browser: parsed.browser as BrowserId,
      ...(typeof parsed.profile === 'string' ? { profile: parsed.profile } : {}),
      importedAt: typeof parsed.importedAt === 'string' ? parsed.importedAt : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveAuthMetadata(metadata: AuthMetadata): void {
  const target = playbookAuthMetadataPath();
  ensureDirectory(path.dirname(target));
  fs.writeFileSync(target, JSON.stringify(metadata, null, 2) + '\n', { encoding: 'utf-8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(target, 0o600);
    } catch {
      // Best-effort on filesystems that do not support chmod.
    }
  }
}

export function clearAuthMetadata(): void {
  fs.rmSync(playbookAuthMetadataPath(), { force: true });
}
