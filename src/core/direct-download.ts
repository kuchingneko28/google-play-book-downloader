import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_USER_AGENT, PLAY_BOOKS_ORIGIN } from '../api/constants';
import { fetchWithRetry } from '../api/http';
import type { LibraryBook, LibraryDownload } from '../api/library';
import type { GoogleBookMetadata } from '../api/types';
import { logger, spinner } from '../ui';
import { formatBytes } from '../ui/progress';
import { formatDuration } from '../utils/format';
import { bookDirectory, bookDirectoryName, looksLikeBookFile, writeMetadataFile } from './artifacts';
import { CookieError, DownloaderError } from './errors';

export interface DirectDownloadOptions {
  book: LibraryBook;
  download: LibraryDownload;
  outputDir: string;
  cookieHeader: string;
  overwrite: boolean;
}

function validateFile(buffer: Buffer, format: 'pdf' | 'epub'): boolean {
  if (format === 'pdf') return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  return buffer[0] === 0x50 && buffer[1] === 0x4b;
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

  let buffer: Buffer;
  try {
    const response = await fetchWithRetry(download.url, {
      headers: {
        cookie: options.cookieHeader,
        referer: `${PLAY_BOOKS_ORIGIN}/books`,
        'user-agent': DEFAULT_USER_AGENT,
        accept: '*/*',
      },
      timeoutMs: 10 * 60_000,
      maxRetries: 1,
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new CookieError('Google rejected the cookies while downloading this book.', {
          code: 'COOKIES_REJECTED',
          hint: 'Re-export fresh Netscape cookies from a signed-in play.google.com/books session.',
        });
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
          hint: 'Your cookies may be expired. Try --rebuild to reconstruct from the reader.',
        },
      );
    }

    buffer = Buffer.from(await response.arrayBuffer());
    if (!validateFile(buffer, download.format)) {
      throw new DownloaderError(`The server did not return a valid ${download.format.toUpperCase()} file.`, {
        hint: 'The direct download may require Adobe DRM. Try --rebuild to reconstruct from the reader.',
      });
    }

    fs.writeFileSync(outputPath, buffer);
    writeMetadataFile(directory, title, libraryMetadata(book));
    progress.stop(`Downloaded ${formatBytes(buffer.length)}`);
  } catch (error) {
    progress.error('Direct download failed');
    throw error;
  }

  logger.success(`Saved in ${formatDuration(Date.now() - startedAt)} · ${formatBytes(buffer.length)}`);
  logger.info(outputPath);
  return outputPath;
}
