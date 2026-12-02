import { describe, expect, it } from 'bun:test';
import { escapeRegex, extractJsonArray, slugifyId, unescapeHtml } from '../utils/text';

describe('escapeRegex', () => {
  it('escapes special regex characters', () => {
    expect(escapeRegex('hello.world')).toBe('hello\\.world');
    expect(escapeRegex('foo+bar?')).toBe('foo\\+bar\\?');
    expect(escapeRegex('(test)')).toBe('\\(test\\)');
    expect(escapeRegex('a|b')).toBe('a\\|b');
  });

  it('passes through safe strings unchanged', () => {
    expect(escapeRegex('hello123')).toBe('hello123');
  });
});

describe('unescapeHtml', () => {
  it('decodes numeric HTML entities', () => {
    expect(unescapeHtml('&#65;&#66;&#67;')).toBe('ABC');
  });

  it('decodes named HTML entities', () => {
    expect(unescapeHtml('&lt;p&gt;Hello &amp; World&lt;/p&gt;')).toBe('<p>Hello & World</p>');
  });

  it('passes through regular text', () => {
    expect(unescapeHtml('Hello World')).toBe('Hello World');
  });
});

describe('extractJsonArray', () => {
  it('extracts nested JSON arrays', () => {
    const source = `window.INIT = {"toc_entry": [{"label":"One","depth":0,"nested":{"x":[1,2]}},{"label":"Two]]"}], "other": true};`;
    expect(extractJsonArray(source, '"toc_entry"')).toEqual([
      { label: 'One', depth: 0, nested: { x: [1, 2] } },
      { label: 'Two]]' },
    ]);
  });

  it('returns null when the marker is missing', () => {
    expect(extractJsonArray('nothing here', '"toc_entry"')).toBeNull();
  });
});

describe('slugifyId', () => {
  it('creates ASCII-safe ids', () => {
    expect(slugifyId('Chapter 1: 開始', 'fallback')).toBe('chapter-1');
    expect(slugifyId('', 'chapter-0001')).toBe('chapter-0001');
    expect(slugifyId('123', 'fallback')).toBe('c-123');
  });
});
