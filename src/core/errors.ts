/**
 * Domain errors for Google Play Book downloads. Each one carries an optional
 * hint so the command envelope can print an actionable follow-up.
 */

import { AppError, type AppErrorOptions } from '../ui/errors';
import { displayUrl } from '../utils/url';

export class DownloaderError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { code: 'DOWNLOADER_ERROR', ...options });
    this.name = new.target.name;
  }
}

export class CookieError extends DownloaderError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, {
      code: 'COOKIE_ERROR',
      hint: 'Run `playbook auth` to import fresh cookies from your browser, or update cookies.txt.',
      ...options,
    });
  }
}

export class KeyExtractionError extends DownloaderError {
  constructor(
    message = 'Could not find or decipher the AES decryption key from the reader page. Your cookies may be invalid or expired.',
  ) {
    super(message, {
      code: 'KEY_EXTRACTION_ERROR',
      hint: 'Run `playbook auth` with the account that owns this book (cookies.txt also works).',
    });
  }
}

export class DecryptionError extends DownloaderError {
  constructor(
    message = 'Decryption failed (BAD_DECRYPT). This usually indicates your cookies in cookies.txt are invalid, expired, or you do not have permission for this book.',
  ) {
    super(message, {
      code: 'DECRYPTION_ERROR',
      hint: 'Refresh your cookies and try again.',
    });
  }
}

export class FormatUnsupportedError extends DownloaderError {
  constructor(format: 'pdf' | 'epub', reason?: string) {
    const detail = reason ? ` (${reason})` : '';
    super(`The requested format '${format}' is not available for this book${detail}.`, {
      code: 'FORMAT_UNSUPPORTED',
      hint: 'Try --format auto or the other format.',
    });
  }
}

export class HttpError extends DownloaderError {
  readonly statusCode: number;
  readonly statusText: string;

  constructor(statusCode: number, statusText: string, url?: string) {
    const urlInfo = url ? ` [${displayUrl(url)}]` : '';
    super(`HTTP request failed with status ${statusCode} ${statusText}${urlInfo}`, { code: 'HTTP_ERROR' });
    this.statusCode = statusCode;
    this.statusText = statusText;
  }
}

const COOKIE_HINT =
  'Sign in at https://play.google.com/books, then run `playbook auth` to import fresh cookies from your browser. If you use multiple Google accounts, set PLAYBOOK_AUTHUSER to the right index.';

/** Shared 401/403 message for Google endpoints that require account cookies. */
export function cookieRejectedError(status: number, action = 'this request'): CookieError {
  return new CookieError(`Google rejected the cookies while ${action} (HTTP ${status}).`, {
    code: 'COOKIES_REJECTED',
    hint: COOKIE_HINT,
  });
}
