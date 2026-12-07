import type { BookFormat, RequestedFormat } from './types';
import { CookieError, DownloaderError, HttpError, cookieRejectedError } from '../core/errors';
import { logger } from '../ui';
import { sapiSidHash } from '../utils/cookie';
import { isSecureGoogleHost } from '../utils/url';
import { unescapeHtml } from '../utils/text';
import {
  DEFAULT_USER_AGENT,
  LIBRARY_API_HOST,
  LIBRARY_API_KEY,
  LIBRARY_OVERVIEW_PATH,
  LIBRARY_SYNC_PATH,
  PLAY_BOOKS_ORIGIN,
} from './constants';
import { fetchWithRetry } from './http';

const log = logger.scope('library');

export interface LibraryDownload {
  format: BookFormat;
  url: string;
  /** ACSM files are DRM licenses, not the actual book file. */
  isAcsm: boolean;
}

export interface LibraryBook {
  id: string;
  title: string;
  authors: string[];
  author: string;
  publisher: string;
  publishedAt: string;
  description: string;
  pageCount: number;
  preview: 'full' | 'preview' | 'noview';
  thumbnail?: string;
  downloads: LibraryDownload[];
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatFromDownload(type: unknown, url: string): BookFormat | undefined {
  if (type === 1) return 'epub';
  if (type === 2) return 'pdf';

  const lower = url.toLowerCase();
  if (lower.includes('.epub') || lower.includes('format=epub') || lower.includes('output=epub'))
    return 'epub';
  if (lower.includes('.pdf') || lower.includes('format=pdf') || lower.includes('output=pdf')) return 'pdf';
  return undefined;
}

/** Parse the publisher download links from volume-overview field 5. */
function parseDownloads(item: unknown): LibraryDownload[] {
  const info = asArray(item);
  const groups = asArray(info[9]);
  const byFormat = new Map<BookFormat, LibraryDownload>();

  for (const group of groups) {
    for (const entry of asArray(group)) {
      const fields = asArray(entry);
      const url = asString(fields[1]) || asString(fields[2]);
      if (!url) continue;

      const format = formatFromDownload(fields[0], url);
      if (!format) continue;

      const isAcsm = /\.acsm(?:\?|$)/i.test(url) || url.includes('output=acs4_fulfillment_token');
      const existing = byFormat.get(format);

      // Prefer a real file over an ACSM license when both are offered.
      if (!existing || (existing.isAcsm && !isAcsm)) {
        byFormat.set(format, { format, url, isAcsm });
      }
    }
  }

  return (['epub', 'pdf'] as const)
    .map((format) => byFormat.get(format))
    .filter((download): download is LibraryDownload => Boolean(download));
}

/** Pick a direct (non-ACSM) download for the requested format. */
export function findDirectDownload(
  book: LibraryBook,
  requested: RequestedFormat,
): LibraryDownload | undefined {
  const direct = book.downloads.filter((download) => !download.isAcsm);

  if (requested === 'auto') {
    return (
      direct.find((download) => download.format === 'epub') ??
      direct.find((download) => download.format === 'pdf')
    );
  }

  return direct.find((download) => download.format === requested);
}

/**
 * Pick ACSM license downloads for the requested format.
 *
 * `auto` picks one preferred format instead of fulfilling every license the
 * publisher offers; downloading both EPUB and PDF is slow and rarely wanted.
 */
export function findAcsmDownloads(book: LibraryBook, requested: RequestedFormat): LibraryDownload[] {
  const acsm = book.downloads.filter((download) => download.isAcsm);
  if (requested !== 'auto') return acsm.filter((download) => download.format === requested);

  const preferred =
    acsm.find((download) => download.format === 'epub') ?? acsm.find((download) => download.format === 'pdf');
  return preferred ? [preferred] : [];
}

function parsePreview(tag: string): LibraryBook['preview'] {
  if (tag === 'full' || tag.includes('.full.')) return 'full';
  if (tag === 'noview' || tag.includes('.noview.')) return 'noview';
  return 'preview';
}

/** Convert the raw `SyncUserLibrary` protobuf-JSON array into books. */
export function parseLibraryItems(payload: unknown): LibraryBook[] {
  const items = Array.isArray(payload) ? asArray(payload[0]) : [];
  const books: LibraryBook[] = [];

  for (const item of items) {
    if (!Array.isArray(item)) continue;

    const id = asString(item[0]);
    const meta = asArray(item[1]);
    if (!id || meta.length === 0) continue;

    const title = unescapeHtml(asString(meta[0])).trim() || id;
    const authors = asArray(meta[1])
      .map((author) => unescapeHtml(asString(author)).trim())
      .filter(Boolean);
    const publisher = unescapeHtml(asString(meta[2])).trim();
    const publishedAt = asString(meta[3]).trim();
    const description = stripHtml(unescapeHtml(asString(meta[4])));
    const pageCount = typeof meta[5] === 'number' ? meta[5] : 0;
    const previewTag = asString(meta[6]);
    const preview = parsePreview(previewTag);

    const cover = asArray(meta[7])[0];
    const thumbnail = Array.isArray(cover) ? asString(cover[0]) || undefined : undefined;

    books.push({
      id,
      title,
      authors,
      author: authors.join(', '),
      publisher,
      publishedAt,
      description,
      pageCount,
      preview,
      thumbnail,
      downloads: parseDownloads(item[4]),
    });
  }

  return books;
}

export interface LibraryRequestOptions {
  maxRetries?: number;
  timeoutMs?: number;
}

/** Page size the web shelf uses; one page is usually the whole library. */
const LIBRARY_PAGE_SIZE = 400;
const LIBRARY_MAX_PAGES = 50;

interface LibraryPage {
  books: LibraryBook[];
  total?: number;
  nextToken?: string;
}

/**
 * `SyncUserLibrary` returns the books plus a small metadata tail:
 * `[books, [pageToken], null, [total], [syncToken, null, 1]]`.
 */
function parseLibraryPage(payload: unknown): LibraryPage {
  const fields = asArray(payload);
  const nextToken = asString(asArray(fields[1])[0]) || undefined;

  let total: number | undefined;
  for (const field of fields.slice(1)) {
    if (Array.isArray(field) && field.length === 1 && typeof field[0] === 'number') {
      total = field[0];
      break;
    }
  }

  return { books: parseLibraryItems(payload), total, nextToken };
}

function libraryBody(pageSize: number, token?: string): unknown[] {
  return [null, null, null, null, token ? [pageSize, token] : [pageSize], [null, null, null, true]];
}

async function libraryRequest(
  cookieHeader: string,
  path: string,
  body: unknown,
  options: LibraryRequestOptions = {},
): Promise<unknown> {
  if (!isSecureGoogleHost(`${LIBRARY_API_HOST}/`)) {
    throw new DownloaderError('Library API host must be a secure Google host.', {
      code: 'INSECURE_LIBRARY_HOST',
      hint: 'Set PLAYBOOK_LIBRARY_API_HOST to an https://*.google.com endpoint.',
    });
  }

  const authorization = sapiSidHash(cookieHeader);
  if (!authorization) {
    throw new CookieError('Cookies are missing the SAPISID value needed to read your library.', {
      hint: 'Re-export your Google cookies with all Google domains included.',
    });
  }

  log.debug(`library request: ${path}`);

  const response = await fetchWithRetry(`${LIBRARY_API_HOST}${path}`, {
    method: 'POST',
    headers: {
      cookie: cookieHeader,
      origin: PLAY_BOOKS_ORIGIN,
      referer: `${PLAY_BOOKS_ORIGIN}/books`,
      authorization,
      'x-goog-api-key': LIBRARY_API_KEY,
      'x-goog-authuser': process.env.PLAYBOOK_AUTHUSER || '0',
      'x-user-agent': 'grpc-web-javascript/0.1',
      'content-type': 'application/json+protobuf',
      'user-agent': DEFAULT_USER_AGENT,
    },
    body: JSON.stringify(body),
    ...options,
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw cookieRejectedError(response.status, 'loading your library');
    }

    throw new HttpError(response.status, response.statusText, `${LIBRARY_API_HOST}${path}`);
  }

  return response.json();
}

/**
 * Fetch the user's Play Books library, following page tokens until complete.
 *
 * The web shelf calls `SyncUserLibrary` with a `SAPISIDHASH` header and a
 * protobuf-JSON body. Filter field 4 (`true`) selects all library documents.
 * Passing `[pageSize, pageToken]` in `pagination_options` walks the library;
 * the response reports the total so we can warn when a page is missing.
 */
export async function fetchLibrary(
  cookieHeader: string,
  options: LibraryRequestOptions = {},
): Promise<LibraryBook[]> {
  const books: LibraryBook[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  let total: number | undefined;

  for (let page = 1; page <= LIBRARY_MAX_PAGES; page++) {
    const payload = await libraryRequest(
      cookieHeader,
      LIBRARY_SYNC_PATH,
      libraryBody(LIBRARY_PAGE_SIZE, token),
      options,
    );
    const parsed = parseLibraryPage(payload);
    let added = 0;

    for (const book of parsed.books) {
      if (seen.has(book.id)) continue;
      seen.add(book.id);
      books.push(book);
      added++;
    }

    if (parsed.total !== undefined) total = parsed.total;
    log.debug(`library page ${page}: ${parsed.books.length} books (total ${total ?? 'unknown'})`);

    if (!parsed.nextToken || parsed.nextToken === token) break;
    if (total !== undefined && books.length >= total) break;
    if (added === 0) break;
    token = parsed.nextToken;
  }

  if (total !== undefined && books.length < total) {
    log.warn(`Library returned ${books.length} of ${total} books; re-run to retry.`);
  }

  log.debug(`library: ${books.length} books`);
  return books;
}

/** Fetch one volume, including its publisher download links. */
export async function fetchVolumeOverview(
  cookieHeader: string,
  bookId: string,
): Promise<LibraryBook | undefined> {
  const payload = await libraryRequest(cookieHeader, LIBRARY_OVERVIEW_PATH, [null, [bookId]]);
  const books = parseLibraryItems(payload);
  return books.find((book) => book.id === bookId);
}

/** Used by doctor to explain a missing hash without hitting the API. */
export function hasLibraryAuth(cookieHeader: string): boolean {
  return Boolean(sapiSidHash(cookieHeader));
}
