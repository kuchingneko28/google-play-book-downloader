import type { CAC } from 'cac';
import {
  fetchVolumeOverview,
  findAcsmDownloads,
  findDirectDownload,
  type LibraryBook,
} from '../../api/library';
import type { BookFormat, RequestedFormat } from '../../api/types';
import { downloadAcsmFiles } from '../../core/acsm';
import { getRuntimeOptions, getRuntimePaths } from '../../core/config';
import { downloadDirectFile } from '../../core/direct-download';
import { CookieError, HttpError } from '../../core/errors';
import { runBook } from '../../core/run-book';
import { AppError, describeError, isCancelled, isInteractive, logger } from '../../ui';
import { parseBookId } from '../../utils/book-id';
import { ensureCookieHeader } from '../../utils/cookie';
import { displayUrl } from '../../utils/url';
import { runWizard } from '../wizard';
import { runCommand } from '../run-command';

export interface DownloadOptions {
  format?: string;
  concurrency?: string;
  pace?: string;
  keepTemp?: boolean;
  force?: boolean;
  overwrite?: boolean;
  interactive?: boolean;
  rebuild?: boolean;
  /** Reuse a book already fetched by `library` instead of calling the API again. */
  libraryBook?: LibraryBook;
}

export interface DownloadResult {
  bookId: string;
  title: string;
  format: BookFormat;
  output?: string;
  outputs?: string[];
  source?: 'direct' | 'acsm' | 'reconstructed';
}

function isFormat(value: string): value is RequestedFormat {
  return value === 'pdf' || value === 'epub' || value === 'auto';
}

function parseInteger(value: string | undefined, fallback: number, name: string, minimum: number): number {
  if (value === undefined || value === '') return fallback;

  const text = String(value).trim();
  if (!/^\d+$/.test(text)) {
    throw new AppError(`${name} must be an integer greater than or equal to ${minimum}.`, {
      code: 'INVALID_OPTION',
    });
  }

  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < minimum) {
    throw new AppError(`${name} must be an integer greater than or equal to ${minimum}.`, {
      code: 'INVALID_OPTION',
    });
  }
  return parsed;
}

async function loadLibraryBook(cookieHeader: string, bookId: string): Promise<LibraryBook | undefined> {
  try {
    return await fetchVolumeOverview(cookieHeader, bookId);
  } catch (error) {
    if (error instanceof CookieError) throw error;
    if (error instanceof HttpError && (error.statusCode === 401 || error.statusCode === 403)) throw error;
    logger.debug(`Library metadata check failed: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

function shouldAbortFallback(error: unknown): boolean {
  if (error instanceof CookieError) return true;
  const code = (error as { code?: string }).code;
  return code === 'ADEPT_KEY_ERROR' || code === 'ADEPT_FULFILL_ERROR' || code === 'ADEPT_ACTIVATION_ERROR';
}

function errorMessage(error: unknown): string {
  const details = describeError(error);
  return details.hint ? `${details.message} ${details.hint}` : details.message;
}

export async function downloadCommand(
  bookIdArg: string | undefined,
  options: DownloadOptions = {},
): Promise<DownloadResult> {
  const runtime = getRuntimeOptions();

  let bookId = bookIdArg ? parseBookId(bookIdArg) : '';
  let format = (options.format ?? runtime.format) as RequestedFormat;
  let concurrency = parseInteger(options.concurrency, runtime.concurrency, 'Concurrency', 1);
  if (concurrency > 8) {
    throw new AppError('Concurrency must be between 1 and 8.', { code: 'INVALID_OPTION' });
  }
  const pace = parseInteger(options.pace, runtime.pace, 'Pace', 0);

  if (!isFormat(format)) {
    throw new AppError(`Invalid format '${format}'. Use pdf, epub, or auto.`, { code: 'INVALID_FORMAT' });
  }

  if (!bookId || options.interactive) {
    if (!isInteractive()) {
      throw new AppError('Interactive mode requires a terminal. Pass a book ID instead.', {
        hint: 'Example: playbook download <book-id>',
        code: 'NOT_INTERACTIVE',
      });
    }

    const wizard = await runWizard({ bookId, format, concurrency });
    bookId = wizard.bookId;
    format = wizard.format;
    concurrency = wizard.concurrency;
  }

  if (!bookId) {
    throw new AppError('A Google Play Books volume ID is required.', {
      hint: 'Get it from the reader URL: https://play.google.com/books/reader?id=...',
      code: 'MISSING_BOOK_ID',
    });
  }

  const paths = getRuntimePaths();
  const overwrite = Boolean(options.force || options.overwrite);
  const cookieHeader = await ensureCookieHeader(runtime.cookies);

  if (!options.rebuild) {
    const libraryBook =
      options.libraryBook?.id === bookId ? options.libraryBook : await loadLibraryBook(cookieHeader, bookId);

    if (libraryBook) {
      if (libraryBook.preview === 'noview') {
        throw new AppError(`${libraryBook.title} is not available for download (preview: noview).`, {
          hint: 'Check that the book is still in your library and available in your region.',
          code: 'BOOK_NOT_VIEWABLE',
        });
      }

      const direct = findDirectDownload(libraryBook, format);
      const available = libraryBook.downloads
        .map((download) => `${download.format}${download.isAcsm ? ':acsm' : ':direct'}`)
        .join(', ');
      logger.debug(`available download links: ${available || 'none'}`);
      logger.debug(
        direct
          ? `direct download: ${direct.format} ${displayUrl(direct.url)}`
          : 'no direct publisher file; using ACSM',
      );

      if (direct) {
        try {
          const outputPath = await downloadDirectFile({
            book: libraryBook,
            download: direct,
            outputDir: paths.outputDir,
            cookieHeader,
            overwrite,
          });

          return {
            bookId,
            title: libraryBook.title,
            format: direct.format,
            output: outputPath,
            outputs: [outputPath],
            source: 'direct',
          };
        } catch (error) {
          if (isCancelled(error) || shouldAbortFallback(error)) throw error;
          logger.warn(`Direct download failed: ${errorMessage(error)}. Trying other sources.`);
        }
      }

      const acsm = findAcsmDownloads(libraryBook, format);
      if (acsm.length > 0) {
        try {
          const downloaded = await downloadAcsmFiles({
            book: libraryBook,
            downloads: acsm,
            outputDir: paths.outputDir,
            cookieHeader,
            overwrite,
          });

          if (downloaded.files.length > 0) {
            const output = downloaded.files[0];
            const actualFormat: BookFormat = output.toLowerCase().endsWith('.pdf') ? 'pdf' : 'epub';
            return {
              bookId,
              title: libraryBook.title,
              format: actualFormat,
              output,
              outputs: downloaded.files,
              source: 'acsm',
            };
          }

          logger.warn('The ACSM license could not be decrypted. Rebuilding from the reader instead.');
        } catch (error) {
          if (isCancelled(error) || shouldAbortFallback(error)) throw error;
          logger.warn(`ACSM download failed: ${errorMessage(error)}. Rebuilding from the reader instead.`);
        }
      }
    }

    logger.info('No original publisher file is available; rebuilding from the reader.');
  }

  const result = await runBook({
    bookId,
    format,
    mode: 'download',
    cookies: runtime.cookies,
    cookieHeader,
    outputDir: paths.outputDir,
    tempDir: paths.tempDir,
    pace,
    concurrency,
    keepTemp: Boolean(options.keepTemp),
    overwrite,
  });

  return {
    bookId: result.book.bookId,
    title: result.book.metadata.title,
    format: result.format,
    output: result.outputPath,
    outputs: result.outputPath ? [result.outputPath] : undefined,
    source: 'reconstructed',
  };
}

export function register(cli: CAC): void {
  cli
    .command('download [book-id]', 'Download a purchased Google Play Book')
    .option('-f, --format <format>', 'Output format: pdf, epub, or auto (default: auto)')
    .option('-n, --concurrency <n>', 'Concurrent downloads (default: 2)')
    .option('-p, --pace <ms>', 'Delay between sequential requests (default: 300)')
    .option('--keep-temp', 'Keep temporary decrypted files')
    .option('--force, --overwrite', 'Overwrite an existing download')
    .option('--rebuild', 'Force reconstruction from reader pages/segments')
    .option('--interactive', 'Force the interactive wizard')
    .example('playbook download ABC123XYZ')
    .example('playbook download ABC123XYZ --format epub')
    .example('playbook download ABC123XYZ --rebuild')
    .example('playbook download https://play.google.com/books/reader?id=ABC123XYZ')
    .action(async (bookId: string | undefined, options: DownloadOptions) => {
      await runCommand('Download', () => downloadCommand(bookId, options));
    });
}
