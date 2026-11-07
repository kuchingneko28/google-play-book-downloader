import { expect, test, describe, afterEach } from "bun:test";
import fs from "fs";
import path from "path";
import {
  buildEpub,
  escapeXml,
  EpubBookMetadata,
  EpubChapter,
} from "../src/epub/builder";

const TEMP_EPUB_PATH = path.join(__dirname, "temp_test_book.epub");

function readEpubEntry(entry: string): string {
  const result = Bun.spawnSync(["unzip", "-p", TEMP_EPUB_PATH, entry]);
  return result.stdout.toString();
}

describe("epub-builder", () => {
  afterEach(() => {
    if (fs.existsSync(TEMP_EPUB_PATH)) {
      fs.unlinkSync(TEMP_EPUB_PATH);
    }
  });

  test("escapeXml handles special XML characters", () => {
    expect(escapeXml("Tom & Jerry")).toBe("Tom &amp; Jerry");
    expect(escapeXml("<script>alert('xss')</script>")).toBe(
      "&lt;script&gt;alert(&apos;xss&apos;)&lt;/script&gt;",
    );
    expect(escapeXml('"Quotes"')).toBe("&quot;Quotes&quot;");
    expect(escapeXml(null)).toBe("");
    expect(escapeXml(undefined)).toBe("");
  });

  test("builds a valid EPUB 3 archive with NCX fallback", async () => {
    const metadata: EpubBookMetadata = {
      title: "Test Book & Story",
      authors: ["Author One", "Author Two"],
      publisher: "Test Publisher",
      publishedAt: "2024.01.01",
      language: "en",
      volumeId: "test_volume_123",
      direction: "rtl",
      layout: "pre-paginated",
    };

    const chapters: EpubChapter[] = [
      {
        id: "chapter-0001",
        title: "Chapter 1: The Beginning",
        xhtml: `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 1</title></head><body><h1>Chapter 1</h1><p>Hello World</p></body></html>`,
        css: "body { font-family: sans-serif; }",
      },
    ];

    const cover = {
      href: "cover.jpg",
      data: Buffer.from("fake-cover-image-binary-data"),
      mediaType: "image/jpeg",
    };

    const images = [
      {
        href: "images/img1.png",
        data: Buffer.from("fake-image-binary-data"),
        mediaType: "image/png",
      },
    ];

    await buildEpub(TEMP_EPUB_PATH, metadata, chapters, cover, images);

    expect(fs.existsSync(TEMP_EPUB_PATH)).toBe(true);
    expect(fs.statSync(TEMP_EPUB_PATH).size).toBeGreaterThan(100);

    const fileBytes = fs.readFileSync(TEMP_EPUB_PATH);
    expect(fileBytes[0]).toBe(0x50);
    expect(fileBytes[1]).toBe(0x4b);
    expect(readEpubEntry("mimetype")).toBe("application/epub+zip");

    const container = readEpubEntry("META-INF/container.xml");
    expect(container).toContain("OEBPS/content.opf");

    const opf = readEpubEntry("OEBPS/content.opf");
    expect(opf).toContain('unique-identifier="pub-id"');
    expect(opf).toContain("urn:google-play:test_volume_123");
    expect(opf).toContain("<dc:date>2024-01-01</dc:date>");
    expect(opf).toContain('page-progression-direction="rtl"');
    expect(opf).toContain(
      '<meta property="rendition:layout">pre-paginated</meta>',
    );
    expect(opf).toContain('properties="cover-image"');

    const nav = readEpubEntry("OEBPS/nav.xhtml");
    expect(nav).toContain('epub:type="toc"');
    expect(nav).toContain("Chapter 1: The Beginning");

    const ncx = readEpubEntry("OEBPS/toc.ncx");
    expect(ncx).toContain('<navPoint id="navPoint-1" playOrder="1">');

    const coverXhtml = readEpubEntry("OEBPS/cover.xhtml");
    expect(coverXhtml).toContain('epub:type="cover"');
  });

  test("rejects reserved chapter ids", async () => {
    const metadata: EpubBookMetadata = {
      title: "Reserved",
      authors: ["Author"],
      publisher: "Publisher",
      publishedAt: "2024",
      language: "en",
      volumeId: "reserved",
    };

    for (const id of ["cover", "nav"]) {
      const chapter: EpubChapter = {
        id,
        title: id,
        xhtml: "<html><body>Reserved</body></html>",
      };

      await expect(
        buildEpub(TEMP_EPUB_PATH, metadata, [chapter]),
      ).rejects.toThrow(/reserved/);
    }
  });

  test("rejects duplicate chapter ids", async () => {
    const metadata: EpubBookMetadata = {
      title: "Duplicate",
      authors: ["Author"],
      publisher: "Publisher",
      publishedAt: "2024",
      language: "en",
      volumeId: "duplicate",
    };

    const chapter: EpubChapter = {
      id: "chapter-0001",
      title: "One",
      xhtml: "<html><body>One</body></html>",
    };

    await expect(
      buildEpub(TEMP_EPUB_PATH, metadata, [chapter, chapter]),
    ).rejects.toThrow(/Duplicate EPUB chapter id/);
  });
});
