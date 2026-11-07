import { expect, test, describe } from "bun:test";
import {
  safeName,
  formatBytes,
  escapeRegex,
  unescapeHtml,
  extractJsonArray,
  slugifyId,
} from "../src/utils/text";
import { concurrentMap } from "../src/utils/async";

describe("safeName", () => {
  test("replaces forbidden filesystem characters with underscores", () => {
    expect(safeName("Hello / World : Test * ? < > |")).toBe("Hello_World_Test");
  });

  test("preserves alphanumeric, underscore, hyphen, and dot", () => {
    expect(safeName("test_file-1.0")).toBe("test_file-1.0");
  });

  test("preserves non-ASCII Unicode characters (Japanese, Chinese, Accents)", () => {
    expect(safeName("転生したらスライムだった件 01")).toBe(
      "転生したらスライムだった件_01",
    );
    expect(safeName("三体 / 3-Body Problem")).toBe("三体_3-Body_Problem");
    expect(safeName("Война и мир (Том 1)")).toBe("Война_и_мир_(Том_1)");
    expect(safeName("Café & Crème")).toBe("Café_&_Crème");
  });

  test("collapses multiple consecutive underscores and trims edges", () => {
    expect(safeName("___foo___bar___")).toBe("foo_bar");
    expect(safeName("  ...leading.and.trailing...  ")).toBe(
      "leading.and.trailing",
    );
  });

  test("returns Untitled for empty or only-invalid string", () => {
    expect(safeName("")).toBe("Untitled");
    expect(safeName("   ???///:::   ")).toBe("Untitled");
  });
});

describe("formatBytes", () => {
  test("returns 0 Bytes for zero", () => {
    expect(formatBytes(0)).toBe("0 Bytes");
  });

  test("formats bytes", () => {
    expect(formatBytes(1023)).toBe("1023.00 Bytes");
  });

  test("formats kilobytes", () => {
    expect(formatBytes(2048)).toBe("2.00 KB");
  });

  test("formats megabytes", () => {
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.00 MB");
  });
});

describe("escapeRegex", () => {
  test("escapes special regex characters", () => {
    expect(escapeRegex("hello.world")).toBe("hello\\.world");
    expect(escapeRegex("foo+bar?")).toBe("foo\\+bar\\?");
    expect(escapeRegex("(test)")).toBe("\\(test\\)");
    expect(escapeRegex("a|b")).toBe("a\\|b");
  });

  test("passes through safe strings unchanged", () => {
    expect(escapeRegex("hello123")).toBe("hello123");
  });
});

describe("unescapeHtml", () => {
  test("decodes numeric HTML entities", () => {
    expect(unescapeHtml("&#65;&#66;&#67;")).toBe("ABC");
  });

  test("decodes named HTML entities", () => {
    expect(unescapeHtml("&lt;p&gt;Hello &amp; World&lt;/p&gt;")).toBe(
      "<p>Hello & World</p>",
    );
  });

  test("passes through regular text", () => {
    expect(unescapeHtml("Hello World")).toBe("Hello World");
  });
});

describe("extractJsonArray", () => {
  test("extracts nested JSON arrays", () => {
    const source = `window.INIT = {"toc_entry": [{"label":"One","depth":0,"nested":{"x":[1,2]}},{"label":"Two]]"}], "other": true};`;
    expect(extractJsonArray(source, '"toc_entry"')).toEqual([
      { label: "One", depth: 0, nested: { x: [1, 2] } },
      { label: "Two]]" },
    ]);
  });

  test("returns null when the marker is missing", () => {
    expect(extractJsonArray("nothing here", '"toc_entry"')).toBeNull();
  });
});

describe("slugifyId", () => {
  test("creates ASCII-safe ids", () => {
    expect(slugifyId("Chapter 1: 開始", "fallback")).toBe("chapter-1");
    expect(slugifyId("", "chapter-0001")).toBe("chapter-0001");
    expect(slugifyId("123", "fallback")).toBe("c-123");
  });
});

describe("concurrentMap", () => {
  test("processes all items and preserves order", async () => {
    const result = await concurrentMap(
      [10, 20, 30],
      2,
      async (value) => value * 2,
    );
    expect(result).toEqual([20, 40, 60]);
  });

  test("respects concurrency limit", async () => {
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

  test("handles empty array", async () => {
    const result = await concurrentMap([], 3, async (value: number) => value);
    expect(result).toEqual([]);
  });

  test("handles errors without crashing other tasks when onError provided", async () => {
    const results = await concurrentMap(
      [1, 2, 3],
      2,
      async (value) => {
        if (value === 2) throw new Error("oops");
        return value * 10;
      },
      () => {
        // Handle error
      },
    );
    expect(results[0]).toBe(10);
    expect(results[1]).toBeUndefined();
    expect(results[2]).toBe(30);
  });

  test("works with concurrency of 1 (sequential)", async () => {
    const order: number[] = [];
    await concurrentMap([1, 2, 3], 1, async (value) => {
      order.push(value);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return value;
    });
    expect(order).toEqual([1, 2, 3]);
  });
});
