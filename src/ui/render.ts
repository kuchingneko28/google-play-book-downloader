/** Plain-text and JSON result rendering for non-interactive use. */

import { style } from './terminal';

export function printJson(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function indent(index: number, total: number): string {
  return String(index + 1).padStart(String(total).length) + '.';
}

export interface LibraryRow {
  title: string;
  author?: string;
  publishedAt?: string;
  preview?: string;
  download?: string;
}

export function printLibraryList(books: LibraryRow[]): void {
  const lines = books.map((book, index) => {
    const author = book.author ? ` — ${book.author}` : '';
    const year = book.publishedAt?.slice(0, 4);
    const meta = [year, book.preview && book.preview !== 'full' ? book.preview : '', book.download]
      .filter(Boolean)
      .join(' · ');
    const suffix = meta ? ` ${style.dim(`(${meta})`)}` : '';
    return `${style.dim(indent(index, books.length))} ${book.title}${author}${suffix}`;
  });
  process.stdout.write(lines.join('\n') + '\n');
}
