import { expect, test, describe } from "bun:test";
import {
  DownloaderError,
  CookieError,
  KeyExtractionError,
  DecryptionError,
  FormatUnsupportedError,
  HttpError,
} from "../src/errors";

describe("errors module", () => {
  test("DownloaderError is an instance of Error", () => {
    const err = new DownloaderError("test message");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("DownloaderError");
    expect(err.message).toBe("test message");
  });

  test("CookieError inherits from DownloaderError", () => {
    const err = new CookieError("invalid cookie");
    expect(err).toBeInstanceOf(DownloaderError);
    expect(err.name).toBe("CookieError");
  });

  test("KeyExtractionError provides standard guidance", () => {
    const err = new KeyExtractionError();
    expect(err.message).toContain("Could not find or decipher the AES decryption key");
  });

  test("DecryptionError provides cookie expiration advice", () => {
    const err = new DecryptionError();
    expect(err.message).toContain("BAD_DECRYPT");
  });

  test("FormatUnsupportedError renders readable message", () => {
    const err = new FormatUnsupportedError("pdf", "no pages");
    expect(err.message).toBe("The requested format 'pdf' is not available for this book (no pages).");
  });

  test("HttpError stores status code and status text", () => {
    const err = new HttpError(404, "Not Found", "https://example.com");
    expect(err.statusCode).toBe(404);
    expect(err.statusText).toBe("Not Found");
    expect(err.message).toContain("404 Not Found");
  });
});
