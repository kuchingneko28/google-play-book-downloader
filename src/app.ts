import fs from "fs";
import path from "path";
import { BookContext } from "./book";
import { PlayBooksClient } from "./client/play-books";
import { PdfDownloader } from "./downloader/pdf";
import { EpubDownloader } from "./downloader/epub";
import { DownloaderOptions } from "./downloader/base";
import { DownloaderError, FormatUnsupportedError } from "./errors";
import { metadataLine } from "./metadata";
import { writeMetadataFile, writeTocFile } from "./artifacts";
import { getCookieHeader } from "./utils/cookie";
import { logger, withSpinner } from "./utils/logger";
import { safeName } from "./utils/text";
import { BookFormat, OutputMode, RequestedFormat } from "./types";

export interface RunSettings {
  bookId: string;
  format: RequestedFormat;
  mode: OutputMode;
  cookies?: string;
  outputDir: string;
  tempDir: string;
  pace: number;
  concurrency: number;
  verbose: boolean;
  keepTemp: boolean;
  overwrite: boolean;
}

export interface RunResult {
  book: BookContext;
  format: BookFormat;
  outputPath?: string;
}

/**
 * Entry point shared by the CLI and any future API consumers.
 * Throws typed errors instead of calling `process.exit`.
 */
export async function runBook(settings: RunSettings): Promise<RunResult> {
  if (!settings.bookId.trim()) {
    throw new DownloaderError("A Google Play Books volume ID is required.");
  }

  logger.showDebug = settings.verbose;
  warnAboutCookiePermissions(settings.cookies);

  const cookieHeader = getCookieHeader(settings.cookies);
  const client = new PlayBooksClient({ cookieHeader });
  const book = new BookContext(settings.bookId, client);

  await withSpinner("Fetching book details...", () => book.load());

  const format = resolveFormat(book, settings.format);

  if (settings.mode === "info") {
    printBookInfo(book, format);
    return { book, format };
  }

  if (settings.mode === "metadata") {
    saveArtifacts(book, settings.outputDir);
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
    format === "pdf"
      ? new PdfDownloader(book, downloaderOptions)
      : new EpubDownloader(book, downloaderOptions);

  const outputPath = await downloader.run();
  return { book, format, outputPath };
}

export function resolveFormat(
  book: BookContext,
  requested: RequestedFormat,
): BookFormat {
  if (requested === "auto") {
    return book.detectFormat();
  }

  if (requested === "pdf" && book.pages.length === 0) {
    throw new FormatUnsupportedError(
      "pdf",
      "no scanned pages were found in the manifest",
    );
  }

  if (requested === "epub" && book.segments.length === 0) {
    throw new FormatUnsupportedError(
      "epub",
      "no reflowable text segments were found in the manifest",
    );
  }

  return requested;
}

export function printBookInfo(book: BookContext, format: BookFormat): void {
  const metadata = book.metadata;

  logger.heading(metadata.title);
  logger.meta(metadataLine(metadata));
  logger.blank();
  logger.details([
    ["Pages", book.pages.length],
    ["Segments", book.segments.length],
    ["Preview", metadata.preview],
    ["Detected", format.toUpperCase()],
  ]);
}

function saveArtifacts(book: BookContext, outputRoot: string): void {
  const metadata = book.metadata;
  const directory = path.join(outputRoot, safeName(metadata.title));
  fs.mkdirSync(directory, { recursive: true });

  const metadataPath = writeMetadataFile(
    directory,
    metadata.title,
    book.manifest.metadata,
  );
  const tocPath = writeTocFile(directory, metadata.title, book.toc);

  logger.success(`Metadata saved: ${metadataPath}`);
  if (tocPath) {
    logger.success(`Table of contents saved: ${tocPath}`);
  } else {
    logger.warn("No table of contents was found in the reader page.");
  }
}

function warnAboutCookiePermissions(cookies?: string): void {
  if (!cookies || !fs.existsSync(cookies)) return;

  try {
    const stat = fs.statSync(cookies);
    if (stat.mode & 0o077) {
      logger.warn(
        `Cookies file is readable by other users (mode ${(
          stat.mode & 0o777
        ).toString(8)}). Run: chmod 600 ${cookies}`,
      );
    }
  } catch {
    // Permission checks are best-effort only.
  }
}
