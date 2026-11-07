import { expect, test, describe, afterEach } from "bun:test";
import fs from "fs";
import path from "path";
import { getCookieHeader, parseCookieContent } from "../src/utils/cookie";
import { CookieError } from "../src/errors";

const TEMP_COOKIE_FILE = path.join(__dirname, "temp_cookies_test.txt");

describe("cookie utility", () => {
  afterEach(() => {
    if (fs.existsSync(TEMP_COOKIE_FILE)) {
      fs.unlinkSync(TEMP_COOKIE_FILE);
    }
    delete process.env.GOOGLE_COOKIES;
    delete process.env.GOOGLE_COOKIES_PATH;
  });

  test("throws CookieError if file does not exist", () => {
    expect(() => getCookieHeader("nonexistent_file.txt")).toThrow(CookieError);
  });

  test("throws CookieError if no valid cookies are found", () => {
    fs.writeFileSync(TEMP_COOKIE_FILE, "# Netscape HTTP Cookie File\n");
    expect(() => getCookieHeader(TEMP_COOKIE_FILE)).toThrow(CookieError);
  });

  test("successfully parses valid Netscape cookies", () => {
    const data = [
      "# Netscape HTTP Cookie File",
      ".google.com\tTRUE\t/\tTRUE\t2147483647\tSID\tmy_sid_value",
      ".google.com\tTRUE\t/\tTRUE\t2147483647\tHSID\tmy_hsid_value",
      "invalid_line_without_tabs",
      ".google.com\tTRUE\t/\tTRUE\t2147483647\tBAD_CHAR\tvalue_with_\xff_bad_char",
    ].join("\n");

    fs.writeFileSync(TEMP_COOKIE_FILE, data);

    const header = getCookieHeader(TEMP_COOKIE_FILE);
    expect(header).toBe("SID=my_sid_value; HSID=my_hsid_value");
  });

  test("parses direct cookie header string", () => {
    const headerStr = "SID=abc12345; HSID=def67890";
    const parsed = parseCookieContent(headerStr);
    expect(parsed).toBe("SID=abc12345; HSID=def67890");
  });

  test("falls back to GOOGLE_COOKIES environment variable", () => {
    process.env.GOOGLE_COOKIES = "SID=env_sid_123; SSID=env_ssid_456";
    const header = getCookieHeader();
    expect(header).toBe("SID=env_sid_123; SSID=env_ssid_456");
  });
});
