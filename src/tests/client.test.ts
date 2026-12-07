import { describe, expect, it } from 'bun:test';
import { PlayBooksClient } from '../api/client';

describe('PlayBooksClient', () => {
  it('initializes headers with cookie header and user agent', () => {
    const client = new PlayBooksClient({
      cookieHeader: 'SID=123; HSID=456',
      userAgent: 'CustomUserAgent/1.0',
    });

    const headers = client.getHeaders();
    expect(headers.cookie).toBe('SID=123; HSID=456');
    expect(headers['user-agent']).toBe('CustomUserAgent/1.0');
    expect(headers.referer).toBe('https://play.google.com/books');
  });

  it('only sends cookies to Google hosts', async () => {
    const originalFetch = globalThis.fetch;
    const seen: Array<Record<string, string>> = [];

    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      seen.push(init?.headers as Record<string, string>);
      return new Response('data', { status: 200, headers: { 'content-type': 'image/png' } });
    }) as typeof fetch;

    try {
      const client = new PlayBooksClient({ cookieHeader: 'SID=123' });
      await client.fetchResource('https://books.google.com/books/content?id=1');
      await client.fetchResource('https://example.com/image.png');
      await client.fetchResource('http://books.google.com/books/content?id=1');
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(seen[0].cookie).toBe('SID=123');
    expect(seen[1].cookie).toBeUndefined();
    expect(seen[1].referer).toBeUndefined();
    expect(seen[2].cookie).toBeUndefined();
    expect(seen[2].referer).toBeUndefined();
  });
});
