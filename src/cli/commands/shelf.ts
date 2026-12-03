import type { CAC } from 'cac';
import { fetchLibrary, type LibraryBook } from '../../api/library';
import { getRuntimeOptions } from '../../core/config';
import { getCookieHeader } from '../../utils/cookie';
import { isInteractive, isJson, logger, printShelfList, promptSelect, withSpinner } from '../../ui';
import { downloadCommand } from './download';
import { runCommand } from '../run-command';

export interface ShelfResult {
  total: number;
  books: LibraryBook[];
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
  if (acsm.length > 0) return `ACSM ${acsm.join('/')}`;

  return 'reader only';
}

function bookLabel(book: LibraryBook): string {
  const author = book.author || 'Unknown author';
  const preview =
    book.preview === 'noview' ? ' [unavailable]' : book.preview === 'preview' ? ' [preview]' : '';
  return `${book.title} — ${author}${preview} [${downloadStatus(book)}]`;
}

export async function shelfCommand(): Promise<ShelfResult | undefined> {
  const runtime = getRuntimeOptions();
  const cookieHeader = getCookieHeader(runtime.cookies);

  const books =
    isInteractive() && !isJson()
      ? await withSpinner('Loading your library...', () => fetchLibrary(cookieHeader), 'Library loaded')
      : await fetchLibrary(cookieHeader);

  if (books.length === 0) {
    logger.warn('No books found in your library.');
    return { total: 0, books: [] };
  }

  if (isJson()) return { total: books.length, books };

  if (!isInteractive()) {
    printShelfList(
      books.map((book) => ({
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
    ...books.map((book) => ({ value: book as LibraryBook | null, label: bookLabel(book) })),
    { value: null, label: 'Back' },
  ]);

  if (!picked) return undefined;

  const action = await promptSelect<'download' | 'back'>('Action:', [
    { value: 'download', label: 'Download' },
    { value: 'back', label: '← Back' },
  ]);

  if (action === 'download') {
    await downloadCommand(picked.id);
  }

  return undefined;
}

export function register(cli: CAC): void {
  cli
    .command('shelf', 'List books in your Google Play Books library')
    .example('playbook shelf')
    .example('playbook shelf --json')
    .action(async () => {
      await runCommand('Shelf', () => shelfCommand());
    });
}
