/**
 * Custom error hierarchy for Google Play Book Downloader.
 */

export class DownloaderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class CookieError extends DownloaderError {
  constructor(message: string) {
    super(message);
  }
}

export class KeyExtractionError extends DownloaderError {
  constructor(message = "Could not find or decipher the AES decryption key from the reader page. Your cookies may be invalid or expired.") {
    super(message);
  }
}

export class DecryptionError extends DownloaderError {
  constructor(message = "Decryption failed (BAD_DECRYPT). This usually indicates your cookies in cookies.txt are invalid, expired, or you do not have permission for this book.") {
    super(message);
  }
}

export class ManifestError extends DownloaderError {
  constructor(message: string) {
    super(message);
  }
}

export class FormatUnsupportedError extends DownloaderError {
  constructor(format: "pdf" | "epub", reason?: string) {
    const detail = reason ? ` (${reason})` : "";
    super(`The requested format '${format}' is not available for this book${detail}.`);
  }
}

export class HttpError extends DownloaderError {
  public statusCode: number;
  public statusText: string;

  constructor(statusCode: number, statusText: string, url?: string) {
    const urlInfo = url ? ` [${url}]` : "";
    super(`HTTP request failed with status ${statusCode} ${statusText}${urlInfo}`);
    this.statusCode = statusCode;
    this.statusText = statusText;
  }
}
