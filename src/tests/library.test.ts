import { describe, expect, it } from 'bun:test';
import { findAcsmDownloads, findDirectDownload, parseLibraryItems, type LibraryBook } from '../api/library';

const meta = [
  'Anak Sersan Jadi Panglima',
  ['Eddy Suprapto'],
  'Gramedia Pustaka Utama',
  '2018-02-12',
  '<p>Anak <strong>Sersan</strong></p>',
  42,
  '0.8.8.0.full.3',
  [['https://play.google.com/books/publisher/content/images/frontcover/BOOK1', 1, '#fff', 1656, 2482]],
];

const downloadInfo = [
  3,
  null,
  2,
  null,
  [null, 0],
  null,
  2,
  null,
  null,
  [
    [
      [2, null, 'https://books.google.com/books/download/book-pdf.pdf?id=BOOK1&output=pdf'],
      [1, null, 'https://books.google.com/books/download/book-epub.acsm?id=BOOK1&format=epub'],
    ],
  ],
];

describe('parseLibraryItems', () => {
  it('maps library metadata and publisher downloads into books', () => {
    const payload = [
      [
        ['BOOK1', meta, null, null, downloadInfo],
        [
          'BOOK2',
          ['Preview Only', ['Author One', 'Author Two'], 'Preview Press', null, '', 0, '0.1.1.0.preview.1'],
        ],
        ['BOOK3', ['Hidden', [], '', null, '', 0, '0.1.1.0.noview.0']],
        'not a book',
      ],
      null,
      null,
      [1],
      ['token', null, 1],
    ];

    const books = parseLibraryItems(payload);

    expect(books).toHaveLength(3);
    expect(books[0]).toEqual({
      id: 'BOOK1',
      title: 'Anak Sersan Jadi Panglima',
      authors: ['Eddy Suprapto'],
      author: 'Eddy Suprapto',
      publisher: 'Gramedia Pustaka Utama',
      publishedAt: '2018-02-12',
      description: 'Anak Sersan',
      pageCount: 42,
      preview: 'full',
      thumbnail: 'https://play.google.com/books/publisher/content/images/frontcover/BOOK1',
      downloads: [
        {
          format: 'epub',
          url: 'https://books.google.com/books/download/book-epub.acsm?id=BOOK1&format=epub',
          isAcsm: true,
        },
        {
          format: 'pdf',
          url: 'https://books.google.com/books/download/book-pdf.pdf?id=BOOK1&output=pdf',
          isAcsm: false,
        },
      ],
    });
    expect(books[1]).toMatchObject({
      id: 'BOOK2',
      authors: ['Author One', 'Author Two'],
      author: 'Author One, Author Two',
      publishedAt: '',
      preview: 'preview',
      downloads: [],
    });
    expect(books[2]).toMatchObject({
      id: 'BOOK3',
      title: 'Hidden',
      preview: 'noview',
      downloads: [],
    });
  });

  it('returns an empty list for malformed payloads', () => {
    expect(parseLibraryItems(null)).toEqual([]);
    expect(parseLibraryItems({})).toEqual([]);
    expect(parseLibraryItems([[], null])).toEqual([]);
  });
});

describe('findDirectDownload', () => {
  const book: LibraryBook = {
    id: 'BOOK1',
    title: 'Book',
    authors: [],
    author: '',
    publisher: '',
    publishedAt: '',
    description: '',
    pageCount: 0,
    preview: 'full',
    downloads: [
      { format: 'epub', url: 'https://example.com/book.epub', isAcsm: false },
      { format: 'pdf', url: 'https://example.com/book.pdf', isAcsm: false },
    ],
  };

  it('prefers EPUB for auto', () => {
    expect(findDirectDownload(book, 'auto')?.format).toBe('epub');
  });

  it('respects the requested format', () => {
    expect(findDirectDownload(book, 'pdf')?.format).toBe('pdf');
    expect(findDirectDownload(book, 'epub')?.format).toBe('epub');
  });

  it('ignores ACSM-only downloads', () => {
    const acsmOnly: LibraryBook = {
      ...book,
      downloads: [{ format: 'pdf', url: 'https://example.com/book-pdf.acsm', isAcsm: true }],
    };
    expect(findDirectDownload(acsmOnly, 'pdf')).toBeUndefined();
    expect(findDirectDownload(acsmOnly, 'auto')).toBeUndefined();
  });
});

describe('findAcsmDownloads', () => {
  const book: LibraryBook = {
    id: 'BOOK1',
    title: 'Book',
    authors: [],
    author: '',
    publisher: '',
    publishedAt: '',
    description: '',
    pageCount: 0,
    preview: 'full',
    downloads: [
      { format: 'epub', url: 'https://example.com/book.epub.acsm', isAcsm: true },
      { format: 'pdf', url: 'https://example.com/book.pdf.acsm', isAcsm: true },
    ],
  };

  it('prefers one ACSM license for auto', () => {
    expect(findAcsmDownloads(book, 'auto').map((download) => download.format)).toEqual(['epub']);
  });

  it('falls back to PDF when EPUB is not offered', () => {
    const pdfOnly: LibraryBook = {
      ...book,
      downloads: [{ format: 'pdf', url: 'https://example.com/book.pdf.acsm', isAcsm: true }],
    };
    expect(findAcsmDownloads(pdfOnly, 'auto').map((download) => download.format)).toEqual(['pdf']);
  });

  it('returns only the requested format', () => {
    expect(findAcsmDownloads(book, 'pdf').map((download) => download.format)).toEqual(['pdf']);
  });

  it('ignores direct files', () => {
    const direct: LibraryBook = {
      ...book,
      downloads: [{ format: 'pdf', url: 'https://example.com/book.pdf', isAcsm: false }],
    };
    expect(findAcsmDownloads(direct, 'auto')).toEqual([]);
  });
});
