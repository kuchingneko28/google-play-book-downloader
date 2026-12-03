import { describe, expect, it } from 'bun:test';
import {
  CookieError,
  DecryptionError,
  DownloaderError,
  FormatUnsupportedError,
  HttpError,
  KeyExtractionError,
  cookieRejectedError,
} from '../core/errors';

describe('errors module', () => {
  it('DownloaderError is an instance of Error', () => {
    const error = new DownloaderError('test message');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('DownloaderError');
    expect(error.message).toBe('test message');
    expect(error.code).toBe('DOWNLOADER_ERROR');
  });

  it('CookieError inherits from DownloaderError and carries a hint', () => {
    const error = new CookieError('invalid cookie');
    expect(error).toBeInstanceOf(DownloaderError);
    expect(error.name).toBe('CookieError');
    expect(error.hint).toContain('cookies.txt');
  });

  it('cookieRejectedError explains how to refresh cookies', () => {
    const error = cookieRejectedError(401, 'loading your library');
    expect(error.code).toBe('COOKIES_REJECTED');
    expect(error.message).toContain('loading your library');
    expect(error.hint).toContain('play.google.com/books');
  });

  it('KeyExtractionError provides standard guidance', () => {
    expect(new KeyExtractionError().message).toContain('Could not find or decipher the AES decryption key');
  });

  it('DecryptionError provides cookie expiration advice', () => {
    expect(new DecryptionError().message).toContain('BAD_DECRYPT');
  });

  it('FormatUnsupportedError renders a readable message', () => {
    const error = new FormatUnsupportedError('pdf', 'no pages');
    expect(error.message).toBe("The requested format 'pdf' is not available for this book (no pages).");
  });

  it('HttpError stores status code and status text', () => {
    const error = new HttpError(404, 'Not Found', 'https://example.com');
    expect(error.statusCode).toBe(404);
    expect(error.statusText).toBe('Not Found');
    expect(error.message).toContain('404 Not Found');
  });
});
