import { HttpError, cookieRejectedError } from '../core/errors';
import { logger } from '../ui';
import { formatBytes } from '../ui/progress';
import { imageInfo } from '../utils/image';
import type { GoogleBookManifest } from './types';
import { DEFAULT_USER_AGENT, PAGE_ACCEPT_HEADERS, PLAY_BOOKS_ORIGIN } from './constants';
import { fetchWithRetry } from './http';

export interface PlayBooksClientOptions {
  cookieHeader: string;
  userAgent?: string;
}

export interface DownloadedResource {
  buffer: Buffer;
  mimeType: string;
}

const log = logger.scope('api');

const GOOGLE_HOSTS = ['.google.com', '.googleusercontent.com', '.gstatic.com', '.googleapis.com'];

/** Only Google hosts may receive the account cookie header. */
function isGoogleHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return (
      host === 'google.com' ||
      GOOGLE_HOSTS.some((suffix) => host.endsWith(suffix) || host === suffix.slice(1))
    );
  } catch {
    return false;
  }
}

function responseError(response: Response, url: string, action = 'loading this book'): Error {
  if (response.status === 401 || response.status === 403) {
    return cookieRejectedError(response.status, action);
  }
  return new HttpError(response.status, response.statusText, url);
}

function absoluteUrl(url: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('//')) return `https:${url}`;
  return `${PLAY_BOOKS_ORIGIN}${url.startsWith('/') ? '' : '/'}${url}`;
}

function extensionForMime(mimeType: string): string {
  const mime = mimeType.split(';')[0].trim().toLowerCase();
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/svg+xml') return 'svg';
  return 'jpg';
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
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
      referer: `${PLAY_BOOKS_ORIGIN}/books`,
      cookie: options.cookieHeader,
      'user-agent': options.userAgent || DEFAULT_USER_AGENT,
    };
  }

  getHeaders(): Record<string, string> {
    return { ...this.headers };
  }

  /** Copy the base headers, but never send cookies to non-Google URLs. */
  private headersFor(url: string, extra: Record<string, string> = {}): Record<string, string> {
    const { cookie, referer, ...rest } = this.headers;
    return {
      ...rest,
      ...(isGoogleHost(url) ? { cookie, referer } : {}),
      ...extra,
    };
  }

  /** Reader HTML containing the embedded encryption bitfield. */
  async fetchReaderHtml(bookId: string): Promise<string> {
    const url = `${PLAY_BOOKS_ORIGIN}/books/reader?id=${encodeURIComponent(bookId)}&hl=en`;
    log.debug(`Fetching reader HTML: ${url}`);

    const response = await fetchWithRetry(url, { headers: this.headersFor(url) });
    if (!response.ok) {
      throw responseError(response, url);
    }

    const html = await response.text();
    log.debug(`Reader HTML: ${formatBytes(Buffer.byteLength(html))}`);
    return html;
  }

  /** Manifest describing either scanned pages (`page`) or text segments. */
  async fetchManifest(bookId: string): Promise<GoogleBookManifest> {
    const url = `${PLAY_BOOKS_ORIGIN}/books/volumes/${encodeURIComponent(bookId)}/manifest?hl=en&source=ge-web-app`;
    log.debug(`Fetching manifest: ${url}`);

    const response = await fetchWithRetry(url, { headers: this.headersFor(url) });
    if (!response.ok) {
      throw responseError(response, url);
    }

    const manifest = (await response.json()) as GoogleBookManifest;
    log.debug(`Manifest: ${manifest.page?.length ?? 0} pages, ${manifest.segment?.length ?? 0} segments`);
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
    url.searchParams.set('w', String(options?.width ?? 10000));
    url.searchParams.set('h', String(options?.height ?? 10000));
    url.searchParams.set('zoom', String(options?.zoom ?? 3));
    url.searchParams.set('enc_all', '1');
    url.searchParams.set('img', '1');

    let lastError: Error | undefined;

    for (const accept of PAGE_ACCEPT_HEADERS) {
      try {
        const response = await fetchWithRetry(url.toString(), {
          headers: this.headersFor(url.toString(), { accept }),
        });

        if (!response.ok) {
          lastError = responseError(response, url.toString(), 'downloading page images');
          continue;
        }

        const mimeType = response.headers.get('content-type') || 'image/jpeg';
        if (mimeType.includes('webp')) {
          lastError = new Error('The server returned WebP, which cannot be embedded in a PDF.');
          continue;
        }

        return { buffer: Buffer.from(await response.arrayBuffer()), mimeType };
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }

    throw lastError ?? new Error(`Failed to fetch page image from ${url.toString()}`);
  }

  /** Downloads the encrypted EPUB segment payload (base64 text). */
  async fetchSegment(link: string): Promise<string> {
    const url = new URL(absoluteUrl(link));
    url.searchParams.set('enc_all', '1');
    url.searchParams.set('hl', 'en');

    const response = await fetchWithRetry(url.toString(), { headers: this.headersFor(url.toString()) });
    if (!response.ok) {
      throw responseError(response, url.toString());
    }

    const payload = await response.text();
    log.debug(`Segment payload: ${formatBytes(Buffer.byteLength(payload))}`);
    return payload;
  }

  /**
   * Cover art at the largest rendition Google will serve.
   *
   * `zoom=0` returns the original artwork (often 4000px wide), while `zoom=3`
   * is the reader's standard tier. No `w`/`h` on the first request: adding
   * them makes Google downscale the original to 2500px.
   */
  async fetchCover(bookId: string): Promise<DownloadedResource | null> {
    let best: { buffer: Buffer; mimeType: string; pixels: number } | null = null;

    for (const zoom of ['0', '3']) {
      const extra = zoom === '3' ? '&w=10000&h=10000' : '';
      const url = `https://books.google.com/books/content?id=${encodeURIComponent(
        bookId,
      )}&printsec=frontcover&img=1&zoom=${zoom}${extra}`;

      try {
        const response = await fetchWithRetry(url, { headers: this.headersFor(url) });
        if (!response.ok) continue;

        const mimeType = response.headers.get('content-type') || 'image/jpeg';
        if (!mimeType.startsWith('image/')) continue;

        const buffer = Buffer.from(await response.arrayBuffer());
        const info = imageInfo(buffer);
        const pixels = info ? info.width * info.height : 0;
        if (info) log.debug(`Cover candidate zoom=${zoom}: ${info.width}x${info.height}`);

        if (!best || pixels > best.pixels) best = { buffer, mimeType, pixels };
        if (pixels >= 12_000_000) break;
      } catch {
        // Try the next rendition.
      }
    }

    return best ? { buffer: best.buffer, mimeType: best.mimeType } : null;
  }

  /**
   * Downloads an arbitrary resource referenced by a segment (inline images,
   * fonts, etc.). Google sometimes HTML-escapes the `&` in URLs.
   */
  async fetchResource(url: string): Promise<DownloadedResource> {
    const cleanUrl = absoluteUrl(url.replace(/&amp;/g, '&'));
    const response = await fetchWithRetry(cleanUrl, { headers: this.headersFor(cleanUrl) });
    if (!response.ok) {
      throw responseError(response, cleanUrl, 'downloading book assets');
    }

    return {
      buffer: Buffer.from(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') || 'image/jpeg',
    };
  }

  getResourceExtension(mimeType: string): string {
    return extensionForMime(mimeType);
  }
}
