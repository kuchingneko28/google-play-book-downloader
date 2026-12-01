import { describe, expect, it } from 'bun:test';
import { concurrentMap } from '../utils/async';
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

describe('concurrentMap', () => {
  it('processes all items and preserves order', async () => {
    const result = await concurrentMap([10, 20, 30], 2, async (value) => value * 2);
    expect(result).toEqual([20, 40, 60]);
  });

  it('respects the concurrency limit', async () => {
    let maxConcurrent = 0;
    let current = 0;

    const fn = async (value: number) => {
      current++;
      maxConcurrent = Math.max(maxConcurrent, current);
      await new Promise((resolve) => setTimeout(resolve, 10));
      current--;
      return value;
    };

    await concurrentMap([1, 2, 3, 4, 5], 2, fn);
    expect(maxConcurrent).toBeLessThanOrEqual(2);
  });

  it('handles an empty array', async () => {
    expect(await concurrentMap([], 3, async (value: number) => value)).toEqual([]);
  });

  it('handles errors without crashing other tasks when onError is provided', async () => {
    const results = await concurrentMap(
      [1, 2, 3],
      2,
      async (value) => {
        if (value === 2) throw new Error('oops');
        return value * 10;
      },
      () => {
        // Handle error.
      },
    );
    expect(results[0]).toBe(10);
    expect(results[1]).toBeUndefined();
    expect(results[2]).toBe(30);
  });

  it('works with concurrency of 1 (sequential)', async () => {
    const order: number[] = [];
    await concurrentMap([1, 2, 3], 1, async (value) => {
      order.push(value);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return value;
    });
    expect(order).toEqual([1, 2, 3]);
  });
});
