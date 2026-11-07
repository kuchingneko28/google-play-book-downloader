import * as clack from "@clack/prompts";
import { RequestedFormat } from "./types";

export interface WizardResult {
  bookId: string;
  format: RequestedFormat;
  concurrency: number;
}

/**
 * Accepts a raw book ID or a full Play Books URL and returns the volume ID.
 */
export function parseBookId(input: string): string {
  const value = input.trim();
  if (!value) return "";

  if (!value.includes("id=")) return value;

  try {
    const url = new URL(value);
    return url.searchParams.get("id")?.trim() || value;
  } catch {
    const match = value.match(/[?&]id=([^&#]+)/);
    return match ? decodeURIComponent(match[1]).trim() : value;
  }
}

/**
 * Interactive prompt wizard. Returns `null` when the user cancels.
 */
export async function runWizard(initial: {
  bookId?: string;
  format?: RequestedFormat;
  concurrency?: number;
}): Promise<WizardResult | null> {
  let bookId = initial.bookId?.trim();

  if (!bookId) {
    const answer = await clack.text({
      message: "Book ID or Play Books URL:",
      placeholder: "e.g. AbCdEfGh123",
      validate: (value) =>
        value && parseBookId(value) ? undefined : "Book ID is required",
    });

    if (clack.isCancel(answer)) {
      clack.cancel("Operation cancelled.");
      return null;
    }

    bookId = parseBookId(String(answer));
  }

  const formatAnswer = await clack.select<RequestedFormat>({
    message: "Output format:",
    options: [
      {
        value: "auto",
        label: "Auto-detect (recommended)",
        hint: "Inspects the book manifest",
      },
      { value: "pdf", label: "PDF", hint: "Scanned/high-resolution pages" },
      { value: "epub", label: "EPUB", hint: "Reflowable text and styles" },
    ],
    initialValue: initial.format ?? "auto",
  });

  if (clack.isCancel(formatAnswer)) {
    clack.cancel("Operation cancelled.");
    return null;
  }

  const concurrencyAnswer = await clack.select<string>({
    message: "Concurrency:",
    options: [
      { value: "3", label: "3 (balanced)" },
      { value: "5", label: "5 (fast, may hit rate limits)" },
      { value: "1", label: "1 (sequential, safest)" },
    ],
    initialValue: String(initial.concurrency ?? 3),
  });

  if (clack.isCancel(concurrencyAnswer)) {
    clack.cancel("Operation cancelled.");
    return null;
  }

  return {
    bookId: bookId!,
    format: formatAnswer as RequestedFormat,
    concurrency: Number.parseInt(String(concurrencyAnswer), 10),
  };
}
