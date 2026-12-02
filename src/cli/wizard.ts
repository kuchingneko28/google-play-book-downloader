import type { RequestedFormat } from '../api/types';
import { AppError, isInteractive, promptSelect, promptText } from '../ui';
import { parseBookId } from '../utils/book-id';

export interface WizardResult {
  bookId: string;
  format: RequestedFormat;
  concurrency: number;
}

/** Prompt for a book ID when one was not passed on the command line. */
export async function promptBookId(): Promise<string> {
  if (!isInteractive()) {
    throw new AppError('A Google Play Books volume ID is required.', {
      hint: 'Pass it as an argument: playbook download <book-id>',
      code: 'MISSING_BOOK_ID',
    });
  }

  const answer = await promptText('Book ID or Play Books URL:', {
    placeholder: 'e.g. AbCdEfGh123',
    validate: (value) => (value && parseBookId(value) ? undefined : 'Book ID is required'),
  });
  return parseBookId(answer);
}

/** Interactive prompt wizard. Throws `CancelledError` when the user cancels. */
export async function runWizard(initial: {
  bookId?: string;
  format?: RequestedFormat;
  concurrency?: number;
}): Promise<WizardResult> {
  let bookId = initial.bookId?.trim();

  if (!bookId) {
    bookId = await promptBookId();
  }

  const formatAnswer = await promptSelect<RequestedFormat>(
    'Output format:',
    [
      { value: 'auto', label: 'Auto-detect (recommended)', hint: 'Inspects the book manifest' },
      { value: 'pdf', label: 'PDF', hint: 'Scanned/high-resolution pages' },
      { value: 'epub', label: 'EPUB', hint: 'Reflowable text and styles' },
    ],
    initial.format ?? 'auto',
  );

  const initialConcurrency = [1, 2, 4].includes(initial.concurrency ?? 2) ? (initial.concurrency ?? 2) : 2;

  const concurrencyAnswer = await promptSelect<string>(
    'Concurrency:',
    [
      { value: '2', label: '2 (balanced)' },
      { value: '4', label: '4 (fast, may hit rate limits)' },
      { value: '1', label: '1 (sequential, safest)' },
    ],
    String(initialConcurrency),
  );

  return {
    bookId,
    format: formatAnswer,
    concurrency: Number.parseInt(String(concurrencyAnswer), 10),
  };
}
