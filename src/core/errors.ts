/**
 * Domain errors for Google Play Book downloads. Each one carries an optional
 * hint so the command envelope can print an actionable follow-up.
 */

import { AppError, type AppErrorOptions } from '../ui/errors';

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
      hint: 'Export fresh cookies from Google Play Books and update cookies.txt.',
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
      hint: 'Make sure cookies.txt belongs to an account that owns this book.',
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

export class ManifestError extends DownloaderError {
  constructor(message: string) {
    super(message, { code: 'MANIFEST_ERROR' });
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
    const urlInfo = url ? ` [${url}]` : '';
    super(`HTTP request failed with status ${statusCode} ${statusText}${urlInfo}`, { code: 'HTTP_ERROR' });
    this.statusCode = statusCode;
    this.statusText = statusText;
  }
}
