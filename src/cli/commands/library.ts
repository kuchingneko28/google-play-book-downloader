import type { CAC } from 'cac';
import { fetchLibrary, type LibraryBook } from '../../api/library';
import { getRuntimeOptions } from '../../core/config';
import { ensureCookieHeader } from '../../utils/cookie';
import { isInteractive, isJson, logger, printLibraryList, promptSelect, withSpinner } from '../../ui';
import { downloadCommand } from './download';
import { runCommand } from '../run-command';

export interface LibraryBookJson extends Omit<LibraryBook, 'downloads'> {
  downloads: Array<Pick<LibraryBook['downloads'][number], 'format' | 'isAcsm'>>;
}

export interface LibraryResult {
  total: number;
  books: LibraryBookJson[];
}

export interface LibraryOptions {
  search?: string;
}

function downloadStatus(book: LibraryBook): string {
  const direct = [
    ...new Set(
      book.downloads.filter((download) => !download.isAcsm).map((download) => download.format.toUpperCase()),
    ),
  ];
  if (direct.length > 0) return `direct ${direct.join('/')}`;

  const acsm = [
    ...new Set(
      book.downloads.filter((download) => download.isAcsm).map((download) => download.format.toUpperCase()),
    ),
  ];
  if (acsm.length > 0) return `ACSM only (${acsm.join('/')})`;

  return 'reader only';
}

function bookLabel(book: LibraryBook): string {
  const author = book.author || 'Unknown author';
  const preview =
    book.preview === 'noview' ? ' [unavailable]' : book.preview === 'preview' ? ' [preview]' : '';
  return `${book.title} — ${author}${preview} [${downloadStatus(book)}]`;
}

export async function libraryCommand(options: LibraryOptions = {}): Promise<LibraryResult | undefined> {
  const runtime = getRuntimeOptions();
  const cookieHeader = await ensureCookieHeader(runtime.cookies);

  const books =
    isInteractive() && !isJson()
      ? await withSpinner('Loading your library...', () => fetchLibrary(cookieHeader), 'Library loaded')
      : await fetchLibrary(cookieHeader);

  const search = options.search?.trim().toLowerCase();
  const matching = search
    ? books.filter(
        (book) => book.title.toLowerCase().includes(search) || book.author.toLowerCase().includes(search),
      )
    : books;

  if (matching.length === 0) {
    logger.warn(search ? `No books matched "${options.search}".` : 'No books found in your library.');
    return { total: 0, books: [] };
  }

  if (isJson()) {
    return {
      total: matching.length,
      books: matching.map((book) => ({
        ...book,
        downloads: book.downloads.map(({ format, isAcsm }) => ({ format, isAcsm })),
      })),
    };
  }

  if (!isInteractive()) {
    printLibraryList(
      matching.map((book) => ({
        title: book.title,
        author: book.author,
        publishedAt: book.publishedAt,
        preview: book.preview,
        download: downloadStatus(book),
      })),
    );
    return undefined;
  }

  const picked = await promptSelect<LibraryBook | null>('Select a book:', [
    ...matching.map((book) => ({ value: book as LibraryBook | null, label: bookLabel(book) })),
    { value: null, label: 'Back' },
  ]);

  if (!picked) return undefined;

  const action = await promptSelect<'download' | 'back'>('Action:', [
    { value: 'download', label: 'Download' },
    { value: 'back', label: '← Back' },
  ]);

  if (action === 'download') {
    // The library already fetched the volume overview and download links.
    await downloadCommand(picked.id, { libraryBook: picked });
  }

  return undefined;
}

export function register(cli: CAC): void {
  cli
    .command('library', 'List your Google Play Books library')
    .alias('shelf')
    .option('--search <text>', 'Filter by title or author')
    .example('playbook library --search "hadi"')
    .example('playbook library')
    .example('playbook library --json')
    .action(async (options: LibraryOptions) => {
      await runCommand('Library', () => libraryCommand(options));
    });
}
