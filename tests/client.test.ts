import { expect, test, describe } from "bun:test";
import { PlayBooksClient } from "../src/client/play-books";

describe("PlayBooksClient", () => {
  test("initializes headers with cookie header and user agent", () => {
    const client = new PlayBooksClient({
      cookieHeader: "SID=123; HSID=456",
      userAgent: "CustomUserAgent/1.0",
    });

    const headers = client.getHeaders();
    expect(headers.cookie).toBe("SID=123; HSID=456");
    expect(headers["user-agent"]).toBe("CustomUserAgent/1.0");
    expect(headers.referer).toBe("https://play.google.com/books");
  });
});
