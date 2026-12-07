import fs from 'node:fs';
import path from 'node:path';
import type { NormalizedMetadata } from '../../api/types';
import { isVerbose, logger } from '../../ui';
import { formatBytes } from '../../ui/progress';
import { formatDuration } from '../../utils/duration';
import { slugifyId } from '../../utils/text';
import {
  bookDirectory,
  bookDirectoryName,
  looksLikeBookFile,
  writeMetadataFile,
  writeTocFile,
} from '../artifacts';
import type { BookContext } from '../book';
import { metadataLine } from '../metadata';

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

  protected readonly extension: 'pdf' | 'epub';

  constructor(book: BookContext, options: DownloaderOptions, extension: 'pdf' | 'epub') {
    this.book = book;
    this.options = options;
    this.extension = extension;
    this.metadata = book.metadata;
    this.bookTempDir = path.join(options.tempDir, slugifyId(book.bookId, 'book'));

    const safeTitle = bookDirectoryName(this.metadata.title);
    this.bookOutputDir = bookDirectory(options.outputDir, this.metadata.title);
    this.outputPath = path.join(this.bookOutputDir, `${safeTitle}.${this.extension}`);
  }

  async run(): Promise<string> {
    const startedAt = Date.now();
    fs.mkdirSync(this.bookOutputDir, { recursive: true });
    fs.mkdirSync(this.bookTempDir, { recursive: true, mode: 0o700 });

    if (fs.existsSync(this.outputPath) && !this.options.overwrite) {
      if (looksLikeBookFile(this.outputPath, this.extension)) {
        logger.success(`Already exists: ${this.outputPath}`);
        return this.outputPath;
      }
      logger.warn(`Ignoring incomplete file: ${this.outputPath}`);
    }

    logger.step(this.metadata.title);
    this.logBookInfo();

    await this.download();

    const metadataPath = writeMetadataFile(
      this.bookOutputDir,
      this.metadata.title,
      this.book.manifest.metadata,
    );
    const tocPath = writeTocFile(this.bookOutputDir, this.metadata.title, this.book.toc);

    const size = fs.existsSync(this.outputPath) ? fs.statSync(this.outputPath).size : 0;
    logger.success(`Saved in ${formatDuration(Date.now() - startedAt)} · ${formatBytes(size)}`);
    logger.info(this.outputPath);

    logger.debug(`Metadata saved: ${metadataPath}`);
    if (tocPath) logger.debug(`Table of contents saved: ${tocPath}`);

    this.cleanup();
    return this.outputPath;
  }

  protected logBookInfo(): void {
    logger.info(metadataLine(this.metadata));
  }

  protected warnAboutMissingLinks(kind: 'page' | 'segment', total: number, missing: string[]): void {
    if (missing.length === 0) return;

    const percentage = ((missing.length / total) * 100).toFixed(2);
    const detail = isVerbose() ? ` Missing ${kind}s: [${missing.join(', ')}].` : '';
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
    } catch {
      // Temporary files are optional; never fail a successful download here.
    }
  }

  protected abstract download(): Promise<void>;
}
