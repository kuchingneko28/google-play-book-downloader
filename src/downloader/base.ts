import fs from "fs";
import path from "path";
import { BookContext } from "../book";
import { writeMetadataFile, writeTocFile } from "../artifacts";
import { metadataLine } from "../metadata";
import { logger } from "../utils/logger";
import { formatBytes, safeName } from "../utils/text";
import { NormalizedMetadata } from "../types";

export interface DownloaderOptions {
  outputDir: string;
  tempDir: string;
  pace: number;
  concurrency: number;
  keepTemp: boolean;
  overwrite: boolean;
}

/**
 * Shared lifecycle for the format-specific downloaders:
 *
 *   prepare output -> skip if already present -> download -> save artifacts
 *
 * Subclasses only implement `download()` and declare their extension.
 */
export abstract class BaseDownloader {
  protected readonly book: BookContext;
  protected readonly options: DownloaderOptions;
  protected readonly metadata: NormalizedMetadata;
  protected readonly bookTempDir: string;
  protected readonly bookOutputDir: string;
  protected readonly outputPath: string;

  protected readonly extension: "pdf" | "epub";

  constructor(
    book: BookContext,
    options: DownloaderOptions,
    extension: "pdf" | "epub",
  ) {
    this.book = book;
    this.options = options;
    this.extension = extension;
    this.metadata = book.metadata;
    this.bookTempDir = path.join(options.tempDir, book.bookId);

    const safeTitle = safeName(this.metadata.title);
    this.bookOutputDir = path.join(options.outputDir, safeTitle);
    this.outputPath = path.join(
      this.bookOutputDir,
      `${safeTitle}.${this.extension}`,
    );
  }

  async run(): Promise<string> {
    const startedAt = Date.now();
    fs.mkdirSync(this.bookOutputDir, { recursive: true });
    fs.mkdirSync(this.bookTempDir, { recursive: true });

    if (fs.existsSync(this.outputPath) && !this.options.overwrite) {
      logger.success(`Already exists: ${this.outputPath}`);
      return this.outputPath;
    }

    logger.heading(this.metadata.title);
    this.logBookInfo();

    await this.download();

    const metadataPath = writeMetadataFile(
      this.bookOutputDir,
      this.metadata.title,
      this.book.manifest.metadata,
    );
    const tocPath = writeTocFile(
      this.bookOutputDir,
      this.metadata.title,
      this.book.toc,
    );

    const size = fs.existsSync(this.outputPath)
      ? fs.statSync(this.outputPath).size
      : 0;
    logger.success(
      `Saved in ${formatDuration(Date.now() - startedAt)} · ${formatBytes(size)}`,
    );
    logger.info(this.outputPath);

    logger.debug(`Metadata saved: ${metadataPath}`);
    if (tocPath) logger.debug(`Table of contents saved: ${tocPath}`);

    this.cleanup();
    return this.outputPath;
  }

  protected logBookInfo(): void {
    logger.meta(metadataLine(this.metadata));
  }

  protected warnAboutMissingLinks(
    kind: "page" | "segment",
    total: number,
    missing: string[],
  ): void {
    if (missing.length === 0) return;

    const percentage = ((missing.length / total) * 100).toFixed(2);
    const detail = logger.showDebug
      ? ` Missing ${kind}s: [${missing.join(", ")}].`
      : "";
    logger.warn(
      `Could not find download links for ${missing.length} ${kind}s ` +
        `(${percentage}% of ${total}).${detail} Your cookies may be expired.`,
    );
  }

  protected cleanup(): void {
    if (this.options.keepTemp) {
      logger.info(`Preserved temporary directory: ${this.bookTempDir}`);
      return;
    }

    try {
      if (fs.existsSync(this.bookTempDir)) {
        fs.rmSync(this.bookTempDir, { recursive: true, force: true });
      }
      if (
        fs.existsSync(this.options.tempDir) &&
        fs.readdirSync(this.options.tempDir).length === 0
      ) {
        fs.rmSync(this.options.tempDir, { recursive: true, force: true });
      }
    } catch {
      // Temporary files are optional; never fail a successful download here.
    }
  }

  protected abstract download(): Promise<void>;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return "<1s";

  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}
