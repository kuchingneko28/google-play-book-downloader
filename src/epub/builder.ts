import fs from "fs";
import { randomUUID } from "crypto";
import archiver from "archiver";

export interface EpubBookMetadata {
  title: string;
  authors: string[];
  publisher: string;
  publishedAt: string;
  language: string;
  volumeId: string;
  direction?: "ltr" | "rtl";
  layout?: "reflowable" | "pre-paginated";
}

export interface EpubChapter {
  /** ASCII-safe file name without extension, e.g. `chapter-0001`. */
  id: string;
  title: string;
  xhtml: string;
  css?: string;
}

export interface EpubCover {
  /** Path relative to OEBPS, e.g. `cover.jpg`. */
  href: string;
  data: Buffer;
  mediaType: string;
}

export interface EpubImage {
  /** Path relative to OEBPS, e.g. `images/img-1.png`. */
  href: string;
  data: Buffer;
  mediaType: string;
}

export function escapeXml(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value).replace(/[<>&'"]/g, (char) => {
    switch (char) {
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case "&":
        return "&amp;";
      case "'":
        return "&apos;";
      case '"':
        return "&quot;";
      default:
        return char;
    }
  });
}

function formatDate(value: string): string {
  const normalized = value?.trim().replace(/[./]/g, "-");
  const match = normalized?.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/);
  if (!match) return new Date().getFullYear().toString();

  const [, year, month, day] = match;
  return [year, month?.padStart(2, "0"), day?.padStart(2, "0")]
    .filter(Boolean)
    .join("-");
}

function modifiedTimestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Builds a standards-compliant EPUB 3 archive with an EPUB 2 NCX fallback.
 *
 * Structure:
 *   mimetype (stored first, uncompressed)
 *   META-INF/container.xml
 *   OEBPS/content.opf
 *   OEBPS/nav.xhtml
 *   OEBPS/toc.ncx
 *   OEBPS/cover.xhtml + cover image
 *   OEBPS/<chapter>.xhtml + <chapter>.css
 *   OEBPS/images/*
 */
export function buildEpub(
  outputPath: string,
  metadata: EpubBookMetadata,
  chapters: EpubChapter[],
  cover?: EpubCover,
  images: EpubImage[] = [],
): Promise<void> {
  if (chapters.length === 0) {
    return Promise.reject(new Error("Cannot build an EPUB without chapters."));
  }

  const chapterIds = new Set<string>();
  const reservedIds = new Set(["cover", "nav"]);
  for (const chapter of chapters) {
    if (reservedIds.has(chapter.id)) {
      return Promise.reject(
        new Error(`EPUB chapter id is reserved: ${chapter.id}`),
      );
    }

    if (chapterIds.has(chapter.id)) {
      return Promise.reject(
        new Error(`Duplicate EPUB chapter id: ${chapter.id}`),
      );
    }
    chapterIds.add(chapter.id);
  }

  const authors =
    metadata.authors.length > 0 ? metadata.authors : ["Unknown Author"];
  const language = metadata.language || "en";
  const direction = metadata.direction === "rtl" ? "rtl" : "ltr";
  const layout = metadata.layout ?? "reflowable";
  const identifier = metadata.volumeId
    ? `urn:google-play:${metadata.volumeId}`
    : `urn:uuid:${randomUUID()}`;

  const uniqueImages = [
    ...new Map(images.map((image) => [image.href, image])).values(),
  ];

  const coverMeta = cover ? `<meta name="cover" content="cover-image"/>` : "";
  const renditionMeta =
    layout === "pre-paginated"
      ? `<meta property="rendition:layout">pre-paginated</meta>
    <meta property="rendition:orientation">auto</meta>
    <meta property="rendition:spread">none</meta>`
      : "";

  const coverManifest = cover
    ? `<item id="cover-image" href="${escapeXml(cover.href)}" media-type="${escapeXml(
        cover.mediaType,
      )}" properties="cover-image"/>
    <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>`
    : "";

  const chapterManifest = chapters
    .map(
      (chapter, index) => `<item id="chapter-${index + 1}" href="${escapeXml(
        chapter.id,
      )}.xhtml" media-type="application/xhtml+xml"/>
    <item id="chapter-css-${index + 1}" href="${escapeXml(
      chapter.id,
    )}.css" media-type="text/css"/>`,
    )
    .join("\n    ");

  const imageManifest = uniqueImages
    .map(
      (image, index) =>
        `<item id="image-${index + 1}" href="${escapeXml(
          image.href,
        )}" media-type="${escapeXml(image.mediaType)}"/>`,
    )
    .join("\n    ");

  const spine = [
    cover ? '<itemref idref="cover-page"/>' : "",
    '<itemref idref="nav" linear="no"/>',
    ...chapters.map(
      (_chapter, index) => `<itemref idref="chapter-${index + 1}"/>`,
    ),
  ]
    .filter(Boolean)
    .join("\n    ");

  const contentOpf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="pub-id" version="3.0" xml:lang="${escapeXml(
    language,
  )}" dir="${direction}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${escapeXml(identifier)}</dc:identifier>
    <dc:title>${escapeXml(metadata.title)}</dc:title>
    ${authors
      .map(
        (author, index) =>
          `<dc:creator id="creator-${index + 1}">${escapeXml(author)}</dc:creator>`,
      )
      .join("\n    ")}
    <dc:publisher>${escapeXml(metadata.publisher)}</dc:publisher>
    <dc:date>${escapeXml(formatDate(metadata.publishedAt))}</dc:date>
    <dc:language>${escapeXml(language)}</dc:language>
    <dc:source>urn:google-play:${escapeXml(metadata.volumeId)}</dc:source>
    <meta property="dcterms:modified">${modifiedTimestamp()}</meta>
    ${coverMeta}
    ${renditionMeta}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    ${coverManifest}
    ${chapterManifest}
    ${imageManifest}
  </manifest>
  <spine toc="ncx" page-progression-direction="${direction}">
    ${spine}
  </spine>
</package>`;

  const navXhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(
    language,
  )}">
  <head>
    <meta charset="utf-8"/>
    <title>${escapeXml(metadata.title)}</title>
    <style>
      nav#toc ol { list-style: none; margin: 0; padding: 0; }
      nav#toc li { margin: 0.4em 0; }
      nav#toc a { color: #1a0dab; text-decoration: none; }
    </style>
  </head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>Table of Contents</h1>
      <ol>
        ${chapters
          .map(
            (chapter) =>
              `<li><a href="${escapeXml(
                chapter.id,
              )}.xhtml">${escapeXml(chapter.title)}</a></li>`,
          )
          .join("\n        ")}
      </ol>
    </nav>
  </body>
</html>`;

  const tocNcx = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${escapeXml(
    language,
  )}">
  <head>
    <meta name="dtb:uid" content="${escapeXml(identifier)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(metadata.title)}</text></docTitle>
  <docAuthor><text>${escapeXml(authors[0])}</text></docAuthor>
  <navMap>
    ${chapters
      .map(
        (chapter, index) => `<navPoint id="navPoint-${
          index + 1
        }" playOrder="${index + 1}">
      <navLabel><text>${escapeXml(chapter.title)}</text></navLabel>
      <content src="${escapeXml(chapter.id)}.xhtml"/>
    </navPoint>`,
      )
      .join("\n    ")}
  </navMap>
</ncx>`;

  const coverXhtml = cover
    ? `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(
        language,
      )}">
  <head>
    <meta charset="utf-8"/>
    <title>Cover</title>
    <style>
      html, body { margin: 0; padding: 0; height: 100%; }
      body { text-align: center; background: #ffffff; }
      img { max-width: 100%; max-height: 100%; }
    </style>
  </head>
  <body epub:type="cover">
    <img src="${escapeXml(cover.href)}" alt="Cover"/>
  </body>
</html>`
    : "";

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outputPath);
    const archive = archiver("zip", { zlib: { level: 9 } });

    output.on("close", () => resolve());
    output.on("error", reject);
    archive.on("error", reject);
    archive.on("warning", (error) => {
      if (error.code === "ENOENT") return;
      reject(error);
    });

    archive.pipe(output);

    // The mimetype entry must be first and uncompressed.
    archive.append("application/epub+zip", { name: "mimetype", store: true });
    archive.append(containerXml, { name: "META-INF/container.xml" });
    archive.append(contentOpf, { name: "OEBPS/content.opf" });
    archive.append(navXhtml, { name: "OEBPS/nav.xhtml" });
    archive.append(tocNcx, { name: "OEBPS/toc.ncx" });

    if (cover) {
      archive.append(coverXhtml, { name: "OEBPS/cover.xhtml" });
      archive.append(cover.data, { name: `OEBPS/${cover.href}` });
    }

    for (const chapter of chapters) {
      archive.append(chapter.xhtml, { name: `OEBPS/${chapter.id}.xhtml` });
      archive.append(chapter.css ?? "", { name: `OEBPS/${chapter.id}.css` });
    }

    for (const image of uniqueImages) {
      archive.append(image.data, { name: `OEBPS/${image.href}` });
    }

    archive.finalize();
  });
}
