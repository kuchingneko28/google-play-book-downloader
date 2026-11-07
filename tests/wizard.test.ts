import { expect, test, describe } from "bun:test";
import { parseBookId } from "../src/wizard";

describe("parseBookId", () => {
  test("keeps a bare volume id", () => {
    expect(parseBookId("AbCdEf123")).toBe("AbCdEf123");
    expect(parseBookId("  AbCdEf123  ")).toBe("AbCdEf123");
  });

  test("extracts the id from a reader URL", () => {
    expect(
      parseBookId("https://play.google.com/books/reader?id=AbCdEf123&hl=en"),
    ).toBe("AbCdEf123");
  });

  test("extracts the id from a malformed URL", () => {
    expect(parseBookId("play.google.com/books/reader?id=AbCdEf123")).toBe(
      "AbCdEf123",
    );
  });

  test("returns an empty string for blank input", () => {
    expect(parseBookId("   ")).toBe("");
  });
});
