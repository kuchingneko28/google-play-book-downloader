import fs from 'node:fs';
import path from 'node:path';
import { decryptAdeptEpub, decryptAdeptPdf, fulfillAcsm, loadAdeptActivation } from '../adept';
import { DEFAULT_USER_AGENT, PLAY_BOOKS_ORIGIN } from '../api/constants';
import { fetchWithRetry } from '../api/http';
import type { LibraryBook, LibraryDownload } from '../api/library';
import { logger, spinner } from '../ui';
import { writeFileAtomic } from '../utils/fs';
import { isSecureGoogleHost } from '../utils/url';
import { bookDirectory, bookDirectoryName, looksLikeBookFile, writeMetadataFile } from './artifacts';
import { libraryMetadata } from './direct-download';
import { DownloaderError, cookieRejectedError } from './errors';

export interface AcsmDownloadOptions {
  book: LibraryBook;
  downloads: LibraryDownload[];
  outputDir: string;
  cookieHeader: string;
  overwrite: boolean;
}

export interface AcsmDownloadResult {
  files: string[];
}

function isValidAcsm(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 512).toString('utf-8');
  return head.includes('<fulfillmentToken') || head.includes('adept');
}

async function fetchAcsmBuffer(download: LibraryDownload, cookieHeader: string): Promise<Buffer> {
  const response = await fetchWithRetry(download.url, {
    headers: {
      ...(isSecureGoogleHost(download.url) ? { cookie: cookieHeader } : {}),
      referer: `${PLAY_BOOKS_ORIGIN}/books`,
      'user-agent': DEFAULT_USER_AGENT,
      accept: '*/*',
    },
    timeoutMs: 60_000,
    maxRetries: 1,
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw cookieRejectedError(response.status, 'downloading this ACSM license');
    }

    if (response.status === 429) {
      throw new DownloaderError('Google is rate-limiting ACSM downloads (HTTP 429).', {
        code: 'RATE_LIMITED',
        hint: 'Wait a few minutes and try again.',
      });
    }

    throw new DownloaderError(`ACSM download failed with HTTP ${response.status} ${response.statusText}.`, {
      hint: 'Your cookies may be expired.',
    });
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (!isValidAcsm(buffer)) {
    throw new DownloaderError('The server did not return a valid ACSM license file.');
  }
  return buffer;
}

/**
 * Fulfill an ACSM and decrypt the resulting book entirely in TypeScript.
 *
 * Flow: Google ACSM -> Adobe fulfill request -> encrypted book + rights ->
 * in-process EPUB/PDF decryption -> final file.
 */
export async function downloadAcsmFiles(options: AcsmDownloadOptions): Promise<AcsmDownloadResult> {
  const { book, downloads } = options;
  const result: AcsmDownloadResult = { files: [] };
  if (downloads.length === 0) return result;

  const activation = loadAdeptActivation();
  const title = bookDirectoryName(book.title, book.id);
  const directory = bookDirectory(options.outputDir, book.title, book.id);
  fs.mkdirSync(directory, { recursive: true });

  logger.step(book.title);
  logger.info([book.author, book.publisher, book.publishedAt.slice(0, 4)].filter(Boolean).join(' · '));

  for (const download of downloads) {
    const expectedPath = path.join(directory, `${title}.${download.format}`);
    if (
      fs.existsSync(expectedPath) &&
      !options.overwrite &&
      looksLikeBookFile(expectedPath, download.format)
    ) {
      logger.success(`Already exists: ${expectedPath}`);
      result.files.push(expectedPath);
      continue;
    }

    const progress = spinner();
    progress.start(`Downloading ${download.format.toUpperCase()} ACSM license...`);

    try {
      const acsm = await fetchAcsmBuffer(download, options.cookieHeader);
      progress.stop(`Downloaded ${download.format.toUpperCase()} ACSM`);
      progress.start(`Fulfilling ${download.format.toUpperCase()} with Adobe...`);

      const fulfilled = await fulfillAcsm(acsm, activation, {
        cookieHeader: options.cookieHeader,
      });

      progress.stop(`Fulfilled ${fulfilled.format.toUpperCase()}`);
      progress.start(`Decrypting ${fulfilled.format.toUpperCase()}...`);

      const decrypted =
        fulfilled.format === 'epub'
          ? decryptAdeptEpub(fulfilled.bookBytes, activation.key, {
              rightsXml: fulfilled.rightsXml,
            })
          : await decryptAdeptPdf(fulfilled.bookBytes, activation.key, {
              rightsXml: fulfilled.rightsXml,
            });

      const finalPath = path.join(directory, `${title}.${fulfilled.format}`);
      if (fs.existsSync(finalPath) && !options.overwrite && looksLikeBookFile(finalPath, fulfilled.format)) {
        logger.success(`Already exists: ${finalPath}`);
        result.files.push(finalPath);
        progress.stop(`Already saved ${fulfilled.format.toUpperCase()}`);
        continue;
      }

      writeFileAtomic(finalPath, decrypted);
      fs.rmSync(path.join(directory, `${title}.${fulfilled.format}.acsm`), { force: true });
      result.files.push(finalPath);
      progress.stop(`Saved decrypted ${fulfilled.format.toUpperCase()}`);
      logger.info(finalPath);
    } catch (error) {
      progress.error('Adobe fulfillment failed');
      throw error;
    }
  }

  for (const format of ['pdf', 'epub'] as const) {
    fs.rmSync(path.join(directory, `${title}.${format}.acsm`), { force: true });
  }

  writeMetadataFile(directory, title, libraryMetadata(book));
  return result;
}
