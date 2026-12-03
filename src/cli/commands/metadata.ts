import type { CAC } from 'cac';
import { getRuntimeOptions, getRuntimePaths } from '../../core/config';
import { runBook } from '../../core/run-book';
import { parseBookId } from '../../utils/book-id';
import { promptBookId } from '../wizard';
import { runCommand } from '../run-command';

export interface MetadataResult {
  bookId: string;
  title: string;
  directory: string;
}

export async function metadataCommand(input?: string): Promise<MetadataResult> {
  const runtime = getRuntimeOptions();
  const bookId = input ? parseBookId(input) : await promptBookId();
  const paths = getRuntimePaths();

  const result = await runBook({
    bookId,
    format: 'auto',
    mode: 'metadata',
    cookies: runtime.cookies,
    outputDir: paths.outputDir,
    tempDir: paths.tempDir,
    pace: runtime.pace,
    concurrency: runtime.concurrency,
    keepTemp: false,
    overwrite: false,
  });

  return {
    bookId: result.book.bookId,
    title: result.book.metadata.title,
    directory: result.outputDir ?? paths.outputDir,
  };
}

export function register(cli: CAC): void {
  cli
    .command('metadata [book-id]', 'Save metadata and table of contents only')
    .example('playbook metadata ABC123XYZ')
    .action(async (bookId: string | undefined) => {
      await runCommand('Metadata', () => metadataCommand(bookId));
    });
}
