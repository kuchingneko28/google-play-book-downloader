import {
  GoogleBookManifest,
  GoogleBookMetadata,
  NormalizedMetadata,
} from "./types";

const UNKNOWN_AUTHOR = "Unknown Author";
const UNKNOWN_PUBLISHER = "Unknown Publisher";

function firstNonEmpty(
  ...values: Array<string | undefined>
): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

/**
 * Google returns authors either as a string ("A, B") or as an array.
 * Normalize both into a clean, de-duplicated list.
 */
export function splitAuthors(value: string | string[] | undefined): string[] {
  if (!value) return [];

  const entries = Array.isArray(value) ? value : [value];
  const authors = entries
    .flatMap((entry) => entry.split(/\s*(?:;|\||&)\s*|,\s*/))
    .map((author) => author.trim())
    .filter(Boolean);

  return [...new Set(authors)];
}

/**
 * Converts a loose publication date into an ISO-like `YYYY[-MM[-DD]]`
 * value suitable for EPUB metadata.
 */
export function normalizeDate(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return "";

  const normalized = trimmed.replace(/[./]/g, "-");
  const match = normalized.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/);
  if (!match) return "";

  const [, year, month, day] = match;
  return [year, month?.padStart(2, "0"), day?.padStart(2, "0")]
    .filter(Boolean)
    .join("-");
}

/**
 * One-line author / publisher / year / language summary for the CLI header.
 */
export function metadataLine(metadata: NormalizedMetadata): string {
  const year = normalizeDate(metadata.publishedAt).slice(0, 4);
  return [metadata.author, metadata.publisher, year, metadata.language]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
}

export function normalizeMetadata(
  manifest: GoogleBookManifest,
  fallbackId = "",
): NormalizedMetadata {
  const raw: GoogleBookMetadata = manifest.metadata ?? {};

  const title =
    firstNonEmpty(
      raw.title,
      raw.volume_title,
      manifest.title,
      manifest.volume_id,
      fallbackId,
    ) ?? "Untitled";

  const authors = splitAuthors(
    raw.authors ?? raw.author ?? raw.creator ?? manifest.author,
  );

  const publisher = firstNonEmpty(raw.publisher) ?? UNKNOWN_PUBLISHER;

  const publishedAt =
    firstNonEmpty(raw.pub_date, raw.pubDate, raw.date, raw.publication_date) ??
    "";

  const language = firstNonEmpty(raw.language, manifest.language) ?? "en";

  const preview = firstNonEmpty(raw.preview) ?? "full";
  const pageCount =
    raw.num_pages ?? manifest.page?.length ?? manifest.segment?.length ?? 0;

  return {
    title,
    authors: authors.length > 0 ? authors : [UNKNOWN_AUTHOR],
    author: authors.length > 0 ? authors.join(", ") : UNKNOWN_AUTHOR,
    publisher,
    publishedAt,
    language,
    pageCount,
    preview,
    volumeId: firstNonEmpty(manifest.volume_id, fallbackId) ?? fallbackId,
  };
}
