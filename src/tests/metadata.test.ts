import { describe, expect, it } from 'bun:test';
import type { GoogleBookManifest } from '../api/types';
import { normalizeDate, normalizeMetadata, splitAuthors } from '../core/metadata';

describe('splitAuthors', () => {
  it('handles arrays and separators', () => {
    expect(splitAuthors('Alice, Bob; Carol & Dave')).toEqual(['Alice', 'Bob', 'Carol', 'Dave']);
    expect(splitAuthors(['Alice', 'Bob'])).toEqual(['Alice', 'Bob']);
    expect(splitAuthors(undefined)).toEqual([]);
  });

  it('de-duplicates authors', () => {
    expect(splitAuthors('Alice, Alice')).toEqual(['Alice']);
  });
});

describe('normalizeDate', () => {
  it('normalizes common date formats', () => {
    expect(normalizeDate('2024.01.02')).toBe('2024-01-02');
    expect(normalizeDate('2024/3/7')).toBe('2024-03-07');
    expect(normalizeDate('2024-12')).toBe('2024-12');
    expect(normalizeDate('2024')).toBe('2024');
  });

  it('returns an empty string for invalid dates', () => {
    expect(normalizeDate('')).toBe('');
    expect(normalizeDate('unknown')).toBe('');
  });
});

describe('normalizeMetadata', () => {
  it('normalizes aliases and fallbacks', () => {
    const manifest: GoogleBookManifest = {
      volume_id: 'abc123',
      is_right_to_left: true,
      metadata: {
        volume_title: 'Volume Title',
        authors: 'Author One, Author Two',
        pub_date: '2024.05.06',
        publisher: 'Publisher',
        language: 'id',
        num_pages: 42,
        preview: 'full',
      },
      page: [{ pid: 'p1', order: 0 }],
    };

    expect(normalizeMetadata(manifest)).toEqual({
      title: 'Volume Title',
      authors: ['Author One', 'Author Two'],
      author: 'Author One, Author Two',
      publisher: 'Publisher',
      publishedAt: '2024.05.06',
      language: 'id',
      pageCount: 42,
      preview: 'full',
      volumeId: 'abc123',
    });
  });

  it('uses safe defaults for an empty manifest', () => {
    const metadata = normalizeMetadata({}, 'fallback-id');

    expect(metadata.title).toBe('fallback-id');
    expect(metadata.authors).toEqual(['Unknown Author']);
    expect(metadata.publisher).toBe('Unknown Publisher');
    expect(metadata.language).toBe('en');
    expect(metadata.preview).toBe('full');
    expect(metadata.volumeId).toBe('fallback-id');
  });
});
