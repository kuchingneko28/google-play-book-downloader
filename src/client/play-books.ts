import { fetchWithRetry } from "../utils/async";
import { GoogleBookManifest } from "../types";
import { HttpError } from "../errors";
import { logger } from "../utils/logger";
import { formatBytes } from "../utils/text";

export interface PlayBooksClientOptions {
  cookieHeader: string;
  userAgent?: string;
}

export interface DownloadedResource {
  buffer: Buffer;
  mimeType: string;
}

const PLAY_BOOKS_ORIGIN = "https://play.google.com";
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36";

const PAGE_ACCEPT_HEADERS = [
  "image/png,image/jpeg,image/*;q=0.8",
  "image/png,image/jpeg;q=0.9,*/*;q=0.1",
  "image/png",
];

function absoluteUrl(url: string): string {
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  if (url.startsWith("//")) return `https:${url}`;
  return `${PLAY_BOOKS_ORIGIN}${url.startsWith("/") ? "" : "/"}${url}`;
}

function extensionForMime(mimeType: string): string {
  const mime = mimeType.split(";")[0].trim().toLowerCase();
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  if (mime === "image/svg+xml") return "svg";
  return "jpg";
}

/**
 * Thin HTTP layer around the Google Play Books reader endpoints.
 *
 * It performs no caching itself: callers own any caching they need.
 */
export class PlayBooksClient {
  private readonly headers: Record<string, string>;

  constructor(options: PlayBooksClientOptions) {
    this.headers = {
      accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      referer: `${PLAY_BOOKS_ORIGIN}/books`,
      cookie: options.cookieHeader,
      "user-agent": options.userAgent || DEFAULT_USER_AGENT,
    };
  }

  getHeaders(): Record<string, string> {
    return { ...this.headers };
  }

  /**
   * Reader HTML containing the embedded encryption bitfield.
   */
  async fetchReaderHtml(bookId: string): Promise<string> {
    const url = `${PLAY_BOOKS_ORIGIN}/books/reader?id=${encodeURIComponent(
      bookId,
    )}&hl=en`;
    logger.debug(`Fetching reader HTML: ${url}`);

    const response = await fetchWithRetry(url, { headers: this.headers });
    if (!response.ok) {
      throw new HttpError(response.status, response.statusText, url);
    }

    const html = await response.text();
    logger.debug(`Reader HTML: ${formatBytes(Buffer.byteLength(html))}`);
    return html;
  }

  /**
   * Manifest describing either scanned pages (`page`) or text segments.
   */
  async fetchManifest(bookId: string): Promise<GoogleBookManifest> {
    const url = `${PLAY_BOOKS_ORIGIN}/books/volumes/${encodeURIComponent(
      bookId,
    )}/manifest?hl=en&source=ge-web-app`;
    logger.debug(`Fetching manifest: ${url}`);

    const response = await fetchWithRetry(url, { headers: this.headers });
    if (!response.ok) {
      throw new HttpError(response.status, response.statusText, url);
    }

    const manifest = (await response.json()) as GoogleBookManifest;
    logger.debug(
      `Manifest: ${manifest.page?.length ?? 0} pages, ` +
        `${manifest.segment?.length ?? 0} segments`,
    );
    return manifest;
  }

  /**
   * Downloads one encrypted page image, requesting the highest-resolution
   * variant the server will return. WebP is skipped because pdf-lib cannot
   * embed it directly.
   */
  async fetchPageImage(
    src: string,
    options?: { width?: number; height?: number; zoom?: number },
  ): Promise<DownloadedResource> {
    const url = new URL(absoluteUrl(src));
    url.searchParams.set("w", String(options?.width ?? 10000));
    url.searchParams.set("h", String(options?.height ?? 10000));
    url.searchParams.set("zoom", String(options?.zoom ?? 3));
    url.searchParams.set("enc_all", "1");
    url.searchParams.set("img", "1");

    let lastError: Error | undefined;

    for (const accept of PAGE_ACCEPT_HEADERS) {
      try {
        const response = await fetchWithRetry(url.toString(), {
          headers: { ...this.headers, accept },
        });

        if (!response.ok) {
          lastError = new HttpError(
            response.status,
            response.statusText,
            url.toString(),
          );
          continue;
        }

        const mimeType = response.headers.get("content-type") || "image/jpeg";
        if (mimeType.includes("webp")) {
          lastError = new Error(
            "The server returned WebP, which cannot be embedded in a PDF.",
          );
          continue;
        }

        return {
          buffer: Buffer.from(await response.arrayBuffer()),
          mimeType,
        };
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }

    throw (
      lastError ??
      new Error(`Failed to fetch page image from ${url.toString()}`)
    );
  }

  /**
   * Downloads the encrypted EPUB segment payload (base64 text).
   */
  async fetchSegment(link: string): Promise<string> {
    const url = new URL(absoluteUrl(link));
    url.searchParams.set("enc_all", "1");
    url.searchParams.set("hl", "en");

    const response = await fetchWithRetry(url.toString(), {
      headers: this.headers,
    });
    if (!response.ok) {
      throw new HttpError(response.status, response.statusText, url.toString());
    }

    const payload = await response.text();
    logger.debug(`Segment payload: ${formatBytes(Buffer.byteLength(payload))}`);
    return payload;
  }

  /**
   * High-resolution cover art, if the volume has any.
   */
  async fetchCover(bookId: string): Promise<DownloadedResource | null> {
    const url = `https://books.google.com/books/content?id=${encodeURIComponent(
      bookId,
    )}&printsec=frontcover&img=1&zoom=3`;

    try {
      const response = await fetchWithRetry(url, { headers: this.headers });
      if (!response.ok) return null;

      const mimeType = response.headers.get("content-type") || "image/jpeg";
      if (!mimeType.startsWith("image/")) return null;

      const buffer = Buffer.from(await response.arrayBuffer());
      return { buffer, mimeType };
    } catch {
      return null;
    }
  }

  /**
   * Downloads an arbitrary resource referenced by a segment (inline images,
   * fonts, etc.). Google sometimes HTML-escapes the `&` in URLs.
   */
  async fetchResource(url: string): Promise<DownloadedResource> {
    const cleanUrl = absoluteUrl(url.replace(/&amp;/g, "&"));
    const response = await fetchWithRetry(cleanUrl, { headers: this.headers });
    if (!response.ok) {
      throw new HttpError(response.status, response.statusText, cleanUrl);
    }

    return {
      buffer: Buffer.from(await response.arrayBuffer()),
      mimeType: response.headers.get("content-type") || "image/jpeg",
    };
  }

  getResourceExtension(mimeType: string): string {
    return extensionForMime(mimeType);
  }
}
