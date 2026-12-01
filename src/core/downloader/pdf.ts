import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import type { GoogleBookPageManifest } from '../../api/types';
import { logger } from '../../ui';
import { formatBytes, spinner } from '../../ui/progress';
import { concurrentMap, delay } from '../../utils/async';
import { decryptPage } from '../../utils/crypto';
import { imageInfo, pageSizeInPoints } from '../../utils/image';
import type { BookContext } from '../book';
import { DecryptionError, DownloaderError, FormatUnsupportedError } from '../errors';
import { metadataLine } from '../metadata';
import { BaseDownloader, type DownloaderOptions } from './base';

export class PdfDownloader extends BaseDownloader {
  private cachedFiles = new Set<string>();

  constructor(book: BookContext, options: DownloaderOptions) {
    super(book, options, 'pdf');
  }

  protected logBookInfo(): void {
    logger.info(
      `${metadataLine(this.metadata)} · PDF · ${this.book.pages.length} pages · ${this.metadata.preview}`,
    );
  }

  protected async download(): Promise<void> {
    if (this.book.pages.length === 0) {
      throw new FormatUnsupportedError('pdf', 'scanned page images are not available in this volume');
    }

    if (this.metadata.preview !== 'full') {
      logger.warn(
        `Book is in preview mode ('${this.metadata.preview}'). Only the available pages will be downloaded.`,
      );
    }

    const allPages = this.book.pages;
    this.warnAboutMissingLinks(
      'page',
      allPages.length,
      allPages.filter((page) => !page.src).map((page) => page.pid),
    );

    let pages = allPages.filter((page): page is GoogleBookPageManifest & { src: string } =>
      Boolean(page.src && page.pid),
    );

    if (pages.length === 0) {
      throw new DownloaderError(
        'No accessible pages with download links were found. ' +
          'Check that you own this book and that your cookies are valid.',
      );
    }

    if (this.book.manifest.is_right_to_left) {
      logger.warn('Book is right-to-left (manga). Adjusting page pairs.');
      pages = this.adjustRtlPages(pages);
    }

    this.cachedFiles = new Set(fs.existsSync(this.bookTempDir) ? fs.readdirSync(this.bookTempDir) : []);

    const concurrency = Math.max(1, this.options.concurrency);
    const progress = spinner();
    let completed = 0;

    progress.start(`Downloading and decrypting ${pages.length} pages...`);

    let imagePaths: string[];
    try {
      imagePaths = await concurrentMap(pages, concurrency, async (page) => {
        const imagePath = await this.downloadAndDecryptPage(page.src, this.book.key, page.pid);

        completed++;
        progress.message(
          `Downloading and decrypting ${pages.length} pages... ${completed}/${pages.length} · ${page.pid}`,
        );

        if (concurrency === 1 && this.options.pace > 0 && completed < pages.length) {
          await delay(this.options.pace);
        }

        return imagePath;
      });
      progress.stop(`Downloaded ${pages.length} pages`);
    } catch (error) {
      progress.error('Download failed');
      throw error;
    }

    logger.debug(`Prepared ${imagePaths.length} pages`);
    await this.createPdf(imagePaths.filter(Boolean));
  }

  /**
   * Downloads one encrypted page and decrypts it, reusing a previously
   * decrypted file from the temp directory when available.
   */
  private async downloadAndDecryptPage(src: string, key: Buffer, pid: string): Promise<string> {
    const cachedName = [...this.cachedFiles].find((file) => file.startsWith(`${pid}.`));
    if (cachedName) {
      const cachedPath = path.join(this.bookTempDir, cachedName);
      if (fs.existsSync(cachedPath) && fs.statSync(cachedPath).size > 0) {
        logger.debug(`Page ${pid}: cached (${formatBytes(fs.statSync(cachedPath).size)})`);
        return cachedPath;
      }
    }

    const { buffer, mimeType } = await this.book.client.fetchPageImage(src);
    const extension = this.book.client.getResourceExtension(mimeType);
    const filepath = path.join(this.bookTempDir, `${pid}.${extension}`);

    try {
      const decrypted = decryptPage(buffer, key);
      fs.writeFileSync(filepath, decrypted);
      logger.debug(`Page ${pid}: ${mimeType.split(';')[0]}, ${formatBytes(decrypted.length)}`);
    } catch {
      throw new DecryptionError(
        `Failed to decrypt page ${pid}. Check that your cookies are valid and that you own this book.`,
      );
    }

    this.cachedFiles.add(path.basename(filepath));
    return filepath;
  }

  /**
   * Reverses pairs inside the book so right-to-left spreads read correctly,
   * while keeping the first and last page in place.
   */
  private adjustRtlPages<T extends GoogleBookPageManifest>(pages: T[]): T[] {
    if (pages.length <= 2) return pages;

    const front = pages[0];
    const back = pages[pages.length - 1];
    const middle = pages.slice(1, -1);
    const reordered: T[] = [];

    for (let i = 0; i < middle.length; i += 2) {
      reordered.push(...middle.slice(i, i + 2).reverse());
    }

    return [front, ...reordered, back];
  }

  private async createPdf(imagePaths: string[]): Promise<void> {
    const progress = spinner();
    progress.start('Assembling PDF...');
    const pdf = await PDFDocument.create();

    pdf.setTitle(this.metadata.title);
    pdf.setAuthor(this.metadata.author);
    pdf.setSubject('Downloaded from Google Play Books');
    pdf.setKeywords(['Google Play', 'eBook', this.metadata.title]);
    pdf.setCreator('playbook');
    pdf.setProducer('playbook');
    pdf.setLanguage(this.metadata.language);
    pdf.setCreationDate(new Date());
    pdf.setModificationDate(new Date());

    let embedded = 0;

    for (const imagePath of imagePaths) {
      try {
        const bytes = fs.readFileSync(imagePath);
        const kind = detectImageKind(bytes);
        if (!kind) {
          logger.warn(`Skipping unsupported image: ${path.basename(imagePath)}`);
          continue;
        }

        const image = kind === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);

        // Keep the page at the image's intended physical size. Placing the
        // pixels at 1pt each (72 DPI) stretches a 2500px scan across ~35in
        // and makes prints look soft.
        const info = imageInfo(bytes);
        const { width, height } = pageSizeInPoints(image.width, image.height, info?.dpiX);

        const page = pdf.addPage([width, height]);
        page.drawImage(image, { x: 0, y: 0, width, height });

        embedded++;
        logger.debug(`Embedded ${path.basename(imagePath)} (${formatBytes(bytes.length)})`);
        progress.message(`Assembling PDF... ${embedded}/${imagePaths.length}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn(`Skipping page ${path.basename(imagePath)}: ${message}`);
      }
    }

    logger.debug(`PDF: ${embedded}/${imagePaths.length} pages embedded`);

    if (embedded === 0) {
      progress.error('PDF assembly failed');
      throw new DownloaderError('None of the downloaded pages could be embedded into the PDF.');
    }

    await Bun.write(this.outputPath, await pdf.save());
    progress.stop(`PDF assembled (${embedded} pages)`);
  }
}

function detectImageKind(bytes: Buffer): 'png' | 'jpg' | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'jpg';
  }
  return null;
}
