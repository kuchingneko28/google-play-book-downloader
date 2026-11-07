import fs from "fs";
import path from "path";
import { GoogleBookMetadata, GoogleBookTocEntry } from "./types";
import { safeName, unescapeHtml } from "./utils/text";

/**
 * Writes the raw manifest metadata next to the downloaded book.
 */
export function writeMetadataFile(
  directory: string,
  title: string,
  metadata: GoogleBookMetadata | undefined,
): string {
  const target = path.join(directory, `${safeName(title)}_metadata.json`);
  fs.writeFileSync(target, JSON.stringify(metadata ?? {}, null, 2), "utf-8");
  return target;
}

/**
 * Writes a human-readable table of contents. Page numbers are only included
 * when the manifest actually provides them.
 */
export function writeTocFile(
  directory: string,
  title: string,
  entries: GoogleBookTocEntry[],
): string | null {
  if (entries.length === 0) return null;

  const formatted = entries
    .map((entry) => {
      const indent = "  ".repeat(entry.depth ?? 0);
      const label = unescapeHtml(entry.label);
      const line = `${indent}${label}`.padEnd(60, ".");
      return entry.page_index === undefined
        ? line
        : `${line} p.${entry.page_index + 1}`;
    })
    .join("\n");

  const target = path.join(directory, `${safeName(title)}_TOC.txt`);
  fs.writeFileSync(target, formatted, "utf-8");
  return target;
}
