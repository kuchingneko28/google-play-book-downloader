import fs from 'node:fs';
import type { CAC } from 'cac';
import { fetchLibrary } from '../../api/library';
import { CookieError } from '../../core/errors';
import { logger } from '../../ui';
import {
  assertBrowserList,
  clearAuthMetadata,
  importBrowserCookies,
  saveAuthMetadata,
  type BrowserId,
} from '../../utils/browser-cookie';
import { getCookieHeader, hasGoogleAuthCookies, saveManagedCookies } from '../../utils/cookie';
import { playbookCookiesPath } from '../../utils/home';
import { runCommand } from '../run-command';

export interface AuthOptions {
  browser?: string;
  profile?: string;
  skipCheck?: boolean;
  clear?: boolean;
}

export interface AuthResult {
  path: string;
  browser?: BrowserId;
  profile?: string;
  cookies?: number;
  books?: number;
  cleared?: boolean;
}

/**
 * Import Google cookies from an installed browser and verify them against the
 * live library API before saving. This replaces manual cookie export as the
 * normal setup path.
 */
export async function authCommand(options: AuthOptions = {}): Promise<AuthResult> {
  const cookiePath = playbookCookiesPath();

  if (options.clear) {
    fs.rmSync(cookiePath, { force: true });
    clearAuthMetadata();
    logger.success(`Removed saved cookies: ${cookiePath}`);
    return { path: cookiePath, cleared: true };
  }

  const explicit =
    process.env.PLAYBOOK_COOKIES || process.env.GOOGLE_COOKIES || process.env.GOOGLE_COOKIES_PATH;

  let header: string;
  let browser: BrowserId | undefined;
  let warnings: string[] = [];

  if (explicit) {
    header = getCookieHeader();
    logger.info('Using explicit cookies.');
  } else {
    const imported = await importBrowserCookies({
      browsers: assertBrowserList(options.browser),
      ...(options.profile ? { profile: options.profile } : {}),
    });

    if (!imported) {
      throw new CookieError('No signed-in Google browser session was found.', {
        code: 'BROWSER_COOKIES_NOT_FOUND',
        hint: 'Open https://play.google.com/books in Chrome, Edge, or Firefox, sign in, then run `playbook auth` again. You can also pass --cookies.',
      });
    }

    header = imported.header;
    browser = imported.browser;
    warnings = imported.warnings;
  }

  if (!hasGoogleAuthCookies(header)) {
    throw new CookieError('The cookies do not include a Google authentication session.', {
      code: 'BROWSER_COOKIES_INCOMPLETE',
      hint: 'Sign in at https://play.google.com/books with the account that owns the book, then try again.',
    });
  }

  const cookieCount = header.split(';').length;
  let books: number | undefined;

  if (!options.skipCheck) {
    try {
      const library = await fetchLibrary(header, { maxRetries: 0, timeoutMs: 15_000 });
      books = library.length;
    } catch (error) {
      if ((error as { code?: string }).code === 'COOKIES_REJECTED') {
        throw new CookieError('The cookies were rejected by Google.', {
          code: 'COOKIES_REJECTED',
          hint: 'Sign in at https://play.google.com/books with the account that owns the book, then try again.',
        });
      }
      logger.warn(
        `Cookies were loaded but the live library check failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  const saved = saveManagedCookies(header);
  if (browser) {
    saveAuthMetadata({
      browser,
      ...(options.profile ? { profile: options.profile } : {}),
      importedAt: new Date().toISOString(),
    });
  } else {
    clearAuthMetadata();
  }

  if (warnings.length > 0) {
    logger.debug(`Cookie import warnings: ${warnings.join('; ')}`);
  }

  logger.success(`Using ${cookieCount} cookies${browser ? ` from ${browser}` : ''}.`);
  logger.info(`Saved to ${saved}`);
  if (books !== undefined) {
    logger.info(`Library check passed: ${books} ${books === 1 ? 'book' : 'books'} reachable.`);
  }

  return {
    path: saved,
    ...(browser ? { browser } : {}),
    ...(options.profile ? { profile: options.profile } : {}),
    cookies: cookieCount,
    ...(books !== undefined ? { books } : {}),
  };
}

export function register(cli: CAC): void {
  cli
    .command('auth', 'Import Google cookies from your browser')
    .option('--browser <name>', 'Browser to read: chrome, edge, firefox, safari, brave, chromium')
    .option('--profile <name>', 'Browser profile name or path')
    .option('--skip-check', 'Save cookies without a live library check')
    .option('--clear', 'Remove the saved cookies and browser metadata')
    .example('playbook auth')
    .example('playbook auth --browser firefox')
    .example('playbook auth --browser chrome --profile "Profile 2"')
    .action(async (options: AuthOptions) => {
      await runCommand('Auth', () => authCommand(options));
    });
}
