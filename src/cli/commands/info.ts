import type { CAC } from 'cac';
import type { BookFormat } from '../../api/types';
import { getRuntimeOptions } from '../../core/config';
import { runBook } from '../../core/run-book';
import { parseBookId } from '../../utils/book-id';
import { promptBookId } from '../wizard';
import { runCommand } from '../run-command';

export interface InfoResult {
  bookId: string;
  title: string;
  authors: string[];
  publisher: string;
  publishedAt: string;
  language: string;
  preview: string;
  volumeId: string;
  pages: number;
  segments: number;
  format: BookFormat;
}

export async function infoCommand(input?: string): Promise<InfoResult> {
  const runtime = getRuntimeOptions();
  const bookId = input ? parseBookId(input) : await promptBookId();

  const result = await runBook({
    bookId,
    format: 'auto',
    mode: 'info',
    cookies: runtime.cookies,
    outputDir: '',
    tempDir: '',
    pace: runtime.pace,
    concurrency: runtime.concurrency,
    keepTemp: false,
    overwrite: false,
  });

  const metadata = result.book.metadata;
  return {
    bookId: result.book.bookId,
    title: metadata.title,
    authors: metadata.authors,
    publisher: metadata.publisher,
    publishedAt: metadata.publishedAt,
    language: metadata.language,
    preview: metadata.preview,
    volumeId: metadata.volumeId,
    pages: result.book.pages.length,
    segments: result.book.segments.length,
    format: result.format,
  };
}

export function register(cli: CAC): void {
  cli
    .command('info [book-id]', 'Show book details without downloading')
    .example('playbook info ABC123XYZ')
    .example('playbook info ABC123XYZ --json')
    .action(async (bookId: string | undefined) => {
      await runCommand('Info', () => infoCommand(bookId));
    });
}
