import { PlayBooksClient } from "./client/play-books";
import { DownloaderError, KeyExtractionError } from "./errors";
import { normalizeMetadata } from "./metadata";
import {
  BookFormat,
  GoogleBookManifest,
  GoogleBookPageManifest,
  GoogleBookSegmentManifest,
  GoogleBookTocEntry,
  NormalizedMetadata,
} from "./types";
import { decipherKey } from "./utils/crypto";
import { extractJsonArray } from "./utils/text";

/**
 * Lazily-loaded, shared view of a single Google Play Book.
 *
 * Both the CLI (format detection / `--info`) and the format downloaders use
 * this object so the reader HTML and manifest are only fetched once.
 */
export class BookContext {
  readonly bookId: string;
  readonly client: PlayBooksClient;

  private htmlValue?: string;
  private manifestValue?: GoogleBookManifest;
  private keyValue?: Buffer;
  private tocValue?: GoogleBookTocEntry[];
  private metadataValue?: NormalizedMetadata;

  constructor(bookId: string, client: PlayBooksClient) {
    this.bookId = bookId;
    this.client = client;
  }

  async load(): Promise<this> {
    const pending: Array<Promise<void>> = [];

    if (!this.htmlValue) {
      pending.push(
        this.client.fetchReaderHtml(this.bookId).then((html) => {
          this.htmlValue = html;
        }),
      );
    }

    if (!this.manifestValue) {
      pending.push(
        this.client.fetchManifest(this.bookId).then((manifest) => {
          this.manifestValue = manifest;
        }),
      );
    }

    await Promise.all(pending);
    return this;
  }

  get html(): string {
    if (this.htmlValue === undefined) {
      throw new DownloaderError("Book HTML has not been loaded yet.");
    }
    return this.htmlValue;
  }

  get manifest(): GoogleBookManifest {
    if (this.manifestValue === undefined) {
      throw new DownloaderError("Book manifest has not been loaded yet.");
    }
    return this.manifestValue;
  }

  get metadata(): NormalizedMetadata {
    this.metadataValue ??= normalizeMetadata(this.manifest, this.bookId);
    return this.metadataValue;
  }

  get pages(): GoogleBookPageManifest[] {
    return [...(this.manifest.page ?? [])].sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0),
    );
  }

  get segments(): GoogleBookSegmentManifest[] {
    return [...(this.manifest.segment ?? [])].sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0),
    );
  }

  /**
   * The AES key embedded in the reader page. Extracted once and cached.
   */
  get key(): Buffer {
    if (this.keyValue) return this.keyValue;

    const match = this.html.match(
      /<body[\s\S]*?<[^>]+src\s*=\s*["']data:[^"']*?base64,([^"']+)["']/i,
    );
    if (!match) {
      throw new KeyExtractionError();
    }

    const raw = Buffer.from(match[1], "base64").toString("utf-8");
    const key = decipherKey(raw);

    if (key.length !== 16) {
      throw new KeyExtractionError(
        `Extracted an invalid AES key (${key.length} bytes); expected 16.`,
      );
    }

    this.keyValue = key;
    return key;
  }

  /**
   * Table of contents parsed from the reader page, cached on first use.
   */
  get toc(): GoogleBookTocEntry[] {
    if (this.tocValue) return this.tocValue;

    const raw = extractJsonArray(this.html, '"toc_entry"') ?? [];
    const entries: GoogleBookTocEntry[] = [];

    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const label = record.label;
      if (typeof label !== "string" || label.trim() === "") continue;

      entries.push({
        label,
        depth: typeof record.depth === "number" ? record.depth : 0,
        page_index:
          typeof record.page_index === "number" ? record.page_index : undefined,
      });
    }

    this.tocValue = entries;
    return entries;
  }

  /**
   * Picks the best matching format for this volume.
   */
  detectFormat(): BookFormat {
    if (this.segments.length > 0) return "epub";
    if (this.pages.length > 0) return "pdf";
    throw new DownloaderError(
      "No readable pages or text segments were found in this book's manifest.",
    );
  }
}
