import fs from 'node:fs';
import { PlayBooksClient } from '../api/client';
import type { BookFormat, RequestedFormat, RunMode } from '../api/types';
import { isJson, logger, withSpinner } from '../ui';
import { getCookieHeader, resolveCookieSource } from '../utils/cookie';
import { bookDirectory, writeMetadataFile, writeTocFile } from './artifacts';
import { BookContext } from './book';
import type { DownloaderOptions } from './downloader/base';
import { EpubDownloader } from './downloader/epub';
import { PdfDownloader } from './downloader/pdf';
import { DownloaderError, FormatUnsupportedError } from './errors';
import { metadataLine } from './metadata';

export interface RunSettings {
  bookId: string;
  format: RequestedFormat;
  mode: RunMode;
  cookies?: string;
  outputDir: string;
  tempDir: string;
  pace: number;
  concurrency: number;
  keepTemp: boolean;
  overwrite: boolean;
}

export interface RunResult {
  book: BookContext;
  format: BookFormat;
  outputPath?: string;
  /** Directory written in metadata mode. */
  outputDir?: string;
}

/**
 * Entry point shared by the CLI and any future API consumers.
 * Throws typed errors instead of calling `process.exit`.
 */
export async function runBook(settings: RunSettings): Promise<RunResult> {
  if (!settings.bookId.trim()) {
    throw new DownloaderError('A Google Play Books volume ID is required.');
  }

  warnAboutCookiePermissions(settings.cookies);

  const cookieHeader = getCookieHeader(settings.cookies);
  const client = new PlayBooksClient({ cookieHeader });
  const book = new BookContext(settings.bookId, client);

  await withSpinner('Fetching book details...', () => book.load());

  if (settings.mode === 'metadata') {
    const outputDir = saveArtifacts(book, settings.outputDir);
    const format = book.segments.length > 0 ? 'epub' : 'pdf';
    return { book, format, outputDir };
  }

  const format = resolveFormat(book, settings.format);

  if (settings.mode === 'info') {
    if (!isJson()) printBookInfo(book, format);
    return { book, format };
  }

  const downloaderOptions: DownloaderOptions = {
    outputDir: settings.outputDir,
    tempDir: settings.tempDir,
    pace: settings.pace,
    concurrency: settings.concurrency,
    keepTemp: settings.keepTemp,
    overwrite: settings.overwrite,
  };

  const downloader =
    format === 'pdf'
      ? new PdfDownloader(book, downloaderOptions)
      : new EpubDownloader(book, downloaderOptions);

  const outputPath = await downloader.run();
  return { book, format, outputPath };
}

export function resolveFormat(book: BookContext, requested: RequestedFormat): BookFormat {
  if (requested === 'auto') {
    // Prefer the format that actually has downloadable entries.
    if (book.segments.some((segment) => segment.link)) return 'epub';
    if (book.pages.some((page) => page.src)) return 'pdf';
    return book.detectFormat();
  }

  if (requested === 'pdf' && !book.pages.some((page) => page.src)) {
    throw new FormatUnsupportedError('pdf', 'no scanned pages were found in the manifest');
  }

  if (requested === 'epub' && !book.segments.some((segment) => segment.link)) {
    throw new FormatUnsupportedError('epub', 'no reflowable text segments were found in the manifest');
  }

  return requested;
}

export function printBookInfo(book: BookContext, format: BookFormat): void {
  const metadata = book.metadata;

  logger.step(metadata.title);
  logger.info(metadataLine(metadata));
  logger.kv('Pages', String(book.pages.length));
  logger.kv('Segments', String(book.segments.length));
  logger.kv('Preview', metadata.preview);
  logger.kv('Detected', format.toUpperCase());
}

function saveArtifacts(book: BookContext, outputRoot: string): string {
  const metadata = book.metadata;
  const directory = bookDirectory(outputRoot, metadata.title);
  fs.mkdirSync(directory, { recursive: true });

  const metadataPath = writeMetadataFile(directory, metadata.title, book.manifest.metadata);
  const tocPath = writeTocFile(directory, metadata.title, book.toc);

  logger.success(`Metadata saved: ${metadataPath}`);
  if (tocPath) {
    logger.success(`Table of contents saved: ${tocPath}`);
  } else {
    logger.warn('No table of contents was found in the reader page.');
  }

  return directory;
}

function warnAboutCookiePermissions(cookies?: string): void {
  if (process.platform === 'win32') return;

  const source = resolveCookieSource(cookies);
  if (source.kind !== 'file' || !fs.existsSync(source.value)) return;

  try {
    const stat = fs.statSync(source.value);
    if (stat.mode & 0o077) {
      logger.warn(
        `Cookies file is readable by other users (mode ${(stat.mode & 0o777).toString(8)}). Run: chmod 600 ${source.value}`,
      );
    }
  } catch {
    // Permission checks are best-effort only.
  }
}
