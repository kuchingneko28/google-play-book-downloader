import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_USER_AGENT, PLAY_BOOKS_ORIGIN } from '../api/constants';
import { fetchWithRetry } from '../api/http';
import type { LibraryBook, LibraryDownload } from '../api/library';
import { describeError, isCancelled, logger, spinner } from '../ui';
import type { Progress } from '../ui/progress';
import { delay } from '../utils/async';
import { findCookieHook, fulfillAcsm, hasAdobeDrmBackend, removeAdobeDrm } from '../utils/adobe';
import { writeNetscapeCookieFile } from '../utils/cookie';
import { bookDirectory, bookDirectoryName, looksLikeBookFile, writeMetadataFile } from './artifacts';
import { libraryMetadata } from './direct-download';
import { CookieError, DownloaderError } from './errors';

export interface AcsmDownloadOptions {
  book: LibraryBook;
  downloads: LibraryDownload[];
  outputDir: string;
  cookieHeader: string;
  overwrite: boolean;
}

export interface AcsmDownloadResult {
  /** Final decrypted PDF/EPUB files. */
  files: string[];
  /** ACSM licenses kept when decryption was unavailable or failed. */
  licenses: string[];
}

function isValidAcsm(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 512).toString('utf-8');
  return head.includes('<fulfillmentToken') || head.includes('adept');
}

async function fetchAcsm(download: LibraryDownload, targetPath: string, cookieHeader: string): Promise<void> {
  const progress = spinner();
  progress.start(`Downloading ${download.format.toUpperCase()} ACSM license...`);

  try {
    const response = await fetchWithRetry(download.url, {
      headers: {
        cookie: cookieHeader,
        referer: `${PLAY_BOOKS_ORIGIN}/books`,
        'user-agent': DEFAULT_USER_AGENT,
        accept: '*/*',
      },
      timeoutMs: 60_000,
      maxRetries: 1,
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new CookieError('Google rejected the cookies while downloading this ACSM license.', {
          code: 'COOKIES_REJECTED',
          hint: 'Re-export fresh Netscape cookies from a signed-in play.google.com/books session.',
        });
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

    fs.writeFileSync(targetPath, buffer);
    progress.stop(`Downloaded ${download.format.toUpperCase()} ACSM`);
  } catch (error) {
    progress.error('ACSM download failed');
    throw error;
  }
}

function findFulfilledFile(directory: string, prefix: string): string | null {
  if (!fs.existsSync(directory)) return null;

  for (const entry of fs.readdirSync(directory)) {
    if (entry.startsWith(prefix)) return path.join(directory, entry);
  }

  return null;
}

async function ensureAcsm(
  download: LibraryDownload,
  licensePath: string,
  tempLicense: string,
  cookieHeader: string,
): Promise<void> {
  try {
    await fetchAcsm(download, tempLicense, cookieHeader);
  } catch (error) {
    if (!fs.existsSync(licensePath)) throw error;

    fs.copyFileSync(licensePath, tempLicense);
    logger.warn(
      `Could not refresh the ACSM (${error instanceof Error ? error.message : String(error)}); using the existing license.`,
    );
  }
}

function saveLicense(tempLicense: string, licensePath: string, result: AcsmDownloadResult): void {
  fs.copyFileSync(tempLicense, licensePath);
  if (!result.licenses.includes(licensePath)) result.licenses.push(licensePath);
}

function logFailure(error: unknown, fallback: string): void {
  const details = describeError(error);
  logger.warn(`${details.message}${details.hint ? ` ${details.hint}` : ''}. ${fallback}`);
}

function cleanupStaleLicenses(directory: string, title: string): void {
  for (const format of ['pdf', 'epub'] as const) {
    if (fs.existsSync(path.join(directory, `${title}.${format}`))) {
      fs.rmSync(path.join(directory, `${title}.${format}.acsm`), { force: true });
    }
  }
}

async function fulfillWithRetry(
  acsmPath: string,
  outputDir: string,
  outputFile: string,
  progress: Progress,
  env?: NodeJS.ProcessEnv,
): Promise<void> {
  const retryCount = Math.max(0, Number.parseInt(process.env.PLAYBOOK_ACSM_RETRIES ?? '0', 10) || 0);

  const onLine = (line: string): void => {
    if (line.startsWith('Send request to ')) {
      try {
        progress.message(`Adobe: ${new URL(line.slice('Send request to '.length).trim()).host}`);
      } catch {
        progress.message(line);
      }
    } else if (line.startsWith('WARNING') || line.startsWith('Exception') || line.startsWith('Message')) {
      progress.message(line);
    }
  };

  for (let attempt = 0; attempt <= retryCount; attempt++) {
    try {
      await fulfillAcsm(acsmPath, outputDir, outputFile, onLine, env);
      return;
    } catch (error) {
      const details = describeError(error);
      const text = `${details.message} ${details.hint ?? ''}`;
      if (!text.includes('429') || attempt === retryCount) throw error;

      const waitMs = Math.min(30_000, 5_000 * 2 ** attempt);
      progress.message(`Adobe fulfillment is rate-limited; retrying in ${Math.round(waitMs / 1000)}s...`);
      await delay(waitMs);
    }
  }
}

/**
 * Fulfill ACSM licenses automatically:
 *
 *   ACSM -> acsmdownloader -> adept_remove -> final PDF/EPUB
 *
 * Temporary licenses and encrypted files are deleted. If libgourou is
 * unavailable, or decryption fails, only the small `.acsm` license is kept.
 */
export async function downloadAcsmFiles(options: AcsmDownloadOptions): Promise<AcsmDownloadResult> {
  const { book, downloads } = options;
  const result: AcsmDownloadResult = { files: [], licenses: [] };
  if (downloads.length === 0) return result;

  const canDecrypt = hasAdobeDrmBackend();
  const cookieHook = findCookieHook();

  if (canDecrypt) {
    logger.debug(
      cookieHook
        ? `using libcurl cookie hook: ${cookieHook}`
        : 'libcurl cookie hook not found; using ADEPT_COOKIE_FILE with patched libgourou',
    );
  }

  const title = bookDirectoryName(book.title, book.id);
  const directory = bookDirectory(options.outputDir, book.title, book.id);
  fs.mkdirSync(directory, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-acsm-'));

  logger.step(book.title);
  logger.info([book.author, book.publisher, book.publishedAt.slice(0, 4)].filter(Boolean).join(' · '));

  let cookieJar: string | null = null;

  try {
    if (canDecrypt) cookieJar = writeNetscapeCookieFile(options.cookieHeader);

    const toolEnv: NodeJS.ProcessEnv = {
      ...(cookieJar ? { ADEPT_COOKIE_FILE: cookieJar } : {}),
      ...(cookieHook ? { LD_PRELOAD: cookieHook } : {}),
    };

    for (const download of downloads) {
      const format = download.format;
      const finalPath = path.join(directory, `${title}.${format}`);
      const licensePath = path.join(directory, `${title}.${format}.acsm`);

      if (fs.existsSync(finalPath) && !options.overwrite) {
        if (looksLikeBookFile(finalPath, format)) {
          logger.success(`Already exists: ${finalPath}`);
          result.files.push(finalPath);
          continue;
        }
        logger.warn(`Ignoring incomplete file: ${finalPath}`);
      }

      if (!canDecrypt && fs.existsSync(licensePath) && !options.overwrite) {
        logger.success(`Already exists: ${licensePath}`);
        result.licenses.push(licensePath);
        continue;
      }

      const tempLicense = path.join(tempDir, `${format}.acsm`);
      await ensureAcsm(download, licensePath, tempLicense, options.cookieHeader);

      if (!canDecrypt) {
        saveLicense(tempLicense, licensePath, result);
        logger.success(`Saved ACSM license: ${licensePath}`);
        logger.warn('acsmdownloader / adept_remove not found; automatic decryption was skipped.');
        continue;
      }

      const encryptedPrefix = `${format}.encrypted`;
      const progress = spinner();
      progress.start(`Fulfilling ${format.toUpperCase()} with acsmdownloader...`);

      try {
        await fulfillWithRetry(tempLicense, tempDir, encryptedPrefix, progress, toolEnv);
      } catch (error) {
        if (isCancelled(error)) {
          progress.stop();
          throw error;
        }
        progress.error('ACSM fulfillment failed');
        saveLicense(tempLicense, licensePath, result);
        logFailure(error, 'Saved the ACSM license instead.');
        continue;
      }

      const encryptedPath = findFulfilledFile(tempDir, encryptedPrefix);
      if (!encryptedPath) {
        progress.error('ACSM fulfillment produced no file');
        saveLicense(tempLicense, licensePath, result);
        logger.warn('No fulfilled file was produced; saved the ACSM license instead.');
        continue;
      }

      progress.stop(`Fulfilled ${format.toUpperCase()}`);
      progress.start(`Removing Adobe DRM from ${format.toUpperCase()}...`);

      try {
        await removeAdobeDrm(encryptedPath, finalPath);
        result.files.push(finalPath);
        fs.rmSync(licensePath, { force: true });
        progress.stop(`Saved decrypted ${format.toUpperCase()}`);
        logger.info(finalPath);
      } catch (error) {
        if (isCancelled(error)) {
          progress.stop();
          throw error;
        }
        progress.error('Adobe DRM removal failed');
        saveLicense(tempLicense, licensePath, result);
        logFailure(error, 'Saved the ACSM license instead.');
      }
    }
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Temporary files must never hide the original download error.
    }
    if (cookieJar) {
      try {
        fs.rmSync(cookieJar, { force: true });
      } catch {
        // Best-effort: the cookie file expires with the account session.
      }
    }
  }

  writeMetadataFile(directory, title, libraryMetadata(book));
  cleanupStaleLicenses(directory, title);

  if (result.licenses.length > 0) {
    logger.hint(
      canDecrypt
        ? 'ACSM fulfillment did not complete. Check your cookies and try again later; finished formats are skipped.'
        : 'Install libgourou (acsmdownloader + adept_remove) and run adept_activate to decrypt automatically, or keep the .acsm license for Adobe Digital Editions with the same activation.',
    );
  }

  return result;
}
