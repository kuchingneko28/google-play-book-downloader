import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_USER_AGENT, PLAY_BOOKS_ORIGIN } from '../api/constants';
import { fetchWithRetry } from '../api/http';
import type { LibraryBook, LibraryDownload } from '../api/library';
import type { GoogleBookMetadata } from '../api/types';
import { logger, spinner } from '../ui';
import type { Progress } from '../ui/progress';
import { formatBytes } from '../ui/progress';
import { formatDuration } from '../utils/duration';
import { isSecureGoogleHost } from '../utils/url';
import { bookDirectory, bookDirectoryName, looksLikeBookFile, writeMetadataFile } from './artifacts';
import { DownloaderError, cookieRejectedError } from './errors';

export interface DirectDownloadOptions {
  book: LibraryBook;
  download: LibraryDownload;
  outputDir: string;
  cookieHeader: string;
  overwrite: boolean;
}

/** `undefined` means the header is not complete enough to decide yet. */
function headerMatches(head: Buffer, format: 'pdf' | 'epub'): boolean | undefined {
  if (format === 'pdf') {
    if (head.length < 5) return undefined;
    return head.subarray(0, 5).toString('ascii') === '%PDF-';
  }

  if (head.length < 4) return undefined;
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

function progressLine(format: 'pdf' | 'epub', received: number, total: number): string {
  if (total <= 0) return `Downloading ${format.toUpperCase()} file... ${formatBytes(received)}`;

  const percent = Math.min(100, Math.round((received / total) * 100));
  return `Downloading ${format.toUpperCase()} file... ${formatBytes(received)} / ${formatBytes(total)} (${percent}%)`;
}

/**
 * Stream a large publisher file straight to disk instead of buffering the
 * whole PDF/EPUB in memory. The file is written under a temporary name and
 * renamed only after its signature and size checks pass.
 */
async function streamToFile(
  response: Response,
  targetPath: string,
  format: 'pdf' | 'epub',
  progress: Progress,
): Promise<number> {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new DownloaderError('The server returned an empty download response.');
  }

  const total = Number.parseInt(response.headers.get('content-length') ?? '', 10) || 0;
  const tempPath = `${targetPath}.${process.pid}.${Math.random().toString(16).slice(2)}.part`;
  const writer = Bun.file(tempPath).writer();
  let received = 0;
  let head = Buffer.alloc(0);
  let lastUpdate = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;

      if (head.length < 8) {
        head = Buffer.concat([head, Buffer.from(value.subarray(0, Math.min(value.length, 8 - head.length)))]);
      }

      if (headerMatches(head, format) === false) {
        throw new DownloaderError(`The server did not return a valid ${format.toUpperCase()} file.`, {
          hint: 'The direct download may require Adobe DRM. Rebuilding from the reader is the fallback.',
        });
      }

      writer.write(value);
      received += value.length;

      const now = Date.now();
      if (now - lastUpdate >= 250) {
        progress.message(progressLine(format, received, total));
        lastUpdate = now;
      }
    }

    await writer.end();

    if (total > 0 && received < total) {
      throw new DownloaderError(`The download ended early (${received}/${total} bytes).`);
    }

    if (!looksLikeBookFile(tempPath, format)) {
      throw new DownloaderError(`The downloaded ${format.toUpperCase()} file is incomplete.`);
    }

    try {
      fs.renameSync(tempPath, targetPath);
    } catch {
      // Windows cannot rename over an existing file.
      fs.copyFileSync(tempPath, targetPath);
    }
    fs.rmSync(tempPath, { force: true });
    return received;
  } catch (error) {
    await reader.cancel().catch(() => {});
    try {
      await writer.end();
    } catch {
      // The writer may already be closed after a failed stream.
    }
    fs.rmSync(tempPath, { force: true });
    throw error;
  }
}

export function libraryMetadata(book: LibraryBook): GoogleBookMetadata {
  return {
    title: book.title,
    authors: book.authors,
    publisher: book.publisher,
    pub_date: book.publishedAt,
    num_pages: book.pageCount,
    preview: book.preview,
  };
}

/**
 * Download the publisher-provided PDF/EPUB from the library API.
 * This is the original file, not a reconstruction from reader images.
 */
export async function downloadDirectFile(options: DirectDownloadOptions): Promise<string> {
  const { book, download } = options;
  const title = bookDirectoryName(book.title, book.id);
  const directory = bookDirectory(options.outputDir, book.title, book.id);
  const outputPath = path.join(directory, `${title}.${download.format}`);

  if (fs.existsSync(outputPath) && !options.overwrite) {
    if (looksLikeBookFile(outputPath, download.format)) {
      logger.success(`Already exists: ${outputPath}`);
      return outputPath;
    }
    logger.warn(`Ignoring incomplete file: ${outputPath}`);
  }

  fs.mkdirSync(directory, { recursive: true });

  logger.step(book.title);
  logger.info([book.author, book.publisher, book.publishedAt.slice(0, 4)].filter(Boolean).join(' · '));

  const progress = spinner();
  progress.start(`Downloading ${download.format.toUpperCase()} file...`);
  const startedAt = Date.now();

  let size: number;
  try {
    const response = await fetchWithRetry(download.url, {
      headers: {
        ...(isSecureGoogleHost(download.url) ? { cookie: options.cookieHeader } : {}),
        referer: `${PLAY_BOOKS_ORIGIN}/books`,
        'user-agent': DEFAULT_USER_AGENT,
        accept: '*/*',
      },
      timeoutMs: 10 * 60_000,
      maxRetries: 1,
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw cookieRejectedError(response.status, 'downloading this book');
      }

      if (response.status === 429) {
        throw new DownloaderError('Google is rate-limiting this download (HTTP 429).', {
          code: 'RATE_LIMITED',
          hint: 'Wait a few minutes and try again.',
        });
      }

      throw new DownloaderError(
        `Direct download failed with HTTP ${response.status} ${response.statusText}.`,
        {
          hint: 'Your cookies may be expired. The reader rebuild will be tried next.',
        },
      );
    }

    size = await streamToFile(response, outputPath, download.format, progress);
    writeMetadataFile(directory, title, libraryMetadata(book));
    progress.stop(`Downloaded ${formatBytes(size)}`);
  } catch (error) {
    progress.error('Direct download failed');
    throw error;
  }

  logger.success(`Saved in ${formatDuration(Date.now() - startedAt)} · ${formatBytes(size)}`);
  logger.info(outputPath);
  return outputPath;
}
