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
import { AppError, isCancelled, isInteractive, logger } from '../../ui';
import { parseBookId } from '../../utils/book-id';
import { getCookieHeader } from '../../utils/cookie';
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

  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed < minimum) {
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

export async function downloadCommand(
  bookIdArg: string | undefined,
  options: DownloadOptions = {},
): Promise<DownloadResult> {
  const runtime = getRuntimeOptions();

  let bookId = bookIdArg ? parseBookId(bookIdArg) : '';
  let format = (options.format ?? runtime.format) as RequestedFormat;
  let concurrency = parseInteger(options.concurrency, runtime.concurrency, 'Concurrency', 1);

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

  if (!options.rebuild) {
    const cookieHeader = getCookieHeader(runtime.cookies);
    const libraryBook = await loadLibraryBook(cookieHeader, bookId);

    if (!libraryBook) {
      throw new AppError(`Could not find ${bookId} in your library.`, {
        hint: 'Check your cookies, or use --rebuild to reconstruct from the reader.',
        code: 'LIBRARY_LOOKUP_FAILED',
      });
    }

    if (libraryBook.preview === 'noview') {
      throw new AppError(`${libraryBook.title} is not available for download (preview: noview).`, {
        hint: 'Check that the book is still in your library and available in your region.',
        code: 'BOOK_NOT_VIEWABLE',
      });
    }

    const direct = findDirectDownload(libraryBook, format);
    logger.debug(direct ? `direct download: ${direct.format} ${direct.url}` : 'no direct download');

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
          source: 'direct',
        };
      } catch (error) {
        if (isCancelled(error)) throw error;
        logger.warn(
          `Direct download failed: ${error instanceof Error ? error.message : String(error)}. Trying ACSM.`,
        );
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

        return {
          bookId,
          title: libraryBook.title,
          format: acsm[0].format,
          output: downloaded.files[0] ?? downloaded.licenses[0],
          outputs: [...downloaded.files, ...downloaded.licenses],
          source: 'acsm',
        };
      } catch (error) {
        if (isCancelled(error)) throw error;
        if (error instanceof AppError && error.code === 'ADEPT_TOOL_MISSING') throw error;
        throw new AppError(`Could not download the ACSM license for ${libraryBook.title}.`, {
          hint: `${error instanceof Error ? error.message : String(error)} Use --rebuild to reconstruct from the reader.`,
          code: 'ACSM_DOWNLOAD_FAILED',
        });
      }
    }

    throw new AppError(`${libraryBook.title} has no original PDF/EPUB or ACSM license.`, {
      hint: 'Use --rebuild to reconstruct it from the reader.',
      code: 'NO_ORIGINAL_FILE',
    });
  }

  const result = await runBook({
    bookId,
    format,
    mode: 'download',
    cookies: runtime.cookies,
    outputDir: paths.outputDir,
    tempDir: paths.tempDir,
    pace: parseInteger(options.pace, runtime.pace, 'Pace', 0),
    concurrency,
    keepTemp: Boolean(options.keepTemp),
    overwrite,
  });

  return {
    bookId: result.book.bookId,
    title: result.book.metadata.title,
    format: result.format,
    output: result.outputPath,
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
    .option('--rebuild', 'Reconstruct from reader pages/segments instead of downloading the original file')
    .option('--interactive', 'Force the interactive wizard')
    .example('playbook download ABC123XYZ')
    .example('playbook download ABC123XYZ --format epub')
    .example('playbook download ABC123XYZ --rebuild')
    .example('playbook download https://play.google.com/books/reader?id=ABC123XYZ')
    .action(async (bookId: string | undefined, options: DownloadOptions) => {
      await runCommand('Download', () => downloadCommand(bookId, options));
    });
}
