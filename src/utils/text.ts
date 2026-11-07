/**
 * Sanitizes a title string for use in filenames while preserving Unicode alphanumeric
 * characters (e.g. Japanese Kanji/Kana, Chinese characters, Cyrillic, Accented letters)
 * and replacing invalid filesystem characters with underscores.
 */
export function safeName(name: string): string {
  return (
    name
      .trim()
      // Replace characters forbidden across Windows/POSIX filesystems: / \ : * ? " < > | and control chars
      .replace(/[/\\:*?"<>|\x00-\x1F\x7F]/g, "_")
      // Collapse whitespace, underscores, and punctuation sequences
      .replace(/[\s_]+/g, "_")
      // Trim leading/trailing dots and underscores
      .replace(/^[_.]+|[_.]+$/g, "")
      .trim() || "Untitled"
  );
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const sizeIndex = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, sizeIndex)).toFixed(2)} ${sizes[sizeIndex]}`;
}

export function unescapeHtml(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(dec))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extracts the JSON array that follows `marker`, respecting nested arrays,
 * objects, and quoted strings. Returns `null` when nothing valid is found.
 *
 * The reader page embeds structures such as `"toc_entry": [...]` directly in
 * a JavaScript blob, so a plain non-greedy regex stops at the first `}`.
 */
export function extractJsonArray(
  source: string,
  marker: string,
): unknown[] | null {
  const markerIndex = source.indexOf(marker);
  if (markerIndex === -1) return null;

  const start = source.indexOf("[", markerIndex + marker.length);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < source.length; i++) {
    const char = source[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "[" || char === "{") {
      depth++;
    } else if (char === "]" || char === "}") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(start, i + 1));
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

/**
 * Builds a stable, ASCII-only identifier suitable for EPUB file names.
 * The original label is kept for the visible table of contents.
 */
export function slugifyId(input: string, fallback: string): string {
  const slug = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .toLowerCase()
    .slice(0, 64);

  if (!slug) return fallback;
  return /^[a-z]/.test(slug) ? slug : `c-${slug}`;
}
