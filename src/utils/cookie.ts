import fs from "fs";
import { CookieError } from "../errors";

/**
 * Parses raw Netscape cookies format text or cookie header string into a clean cookie string.
 */
export function parseCookieContent(content: string): string {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new CookieError("Cookie content is empty.");
  }

  // Check if it's already a standard "key=value; key2=value2" header format
  if (!trimmed.includes("\t") && trimmed.includes("=")) {
    const validPairs = trimmed
      .split(";")
      .map((pair) => pair.trim())
      .filter((pair) => {
        const [name, ...valParts] = pair.split("=");
        const val = valParts.join("=");
        return name && val && /^[\x20-\x3A\x3C-\x7E]+$/.test(name) && /^[\x20-\x3A\x3C-\x7E]+$/.test(val);
      });

    if (validPairs.length > 0) {
      return validPairs.join("; ");
    }
  }

  // Otherwise parse as Netscape cookie format (tab-delimited)
  const cookies = content
    .split(/\r?\n/)
    .filter((line) => {
      const lineTrim = line.trim();
      return lineTrim && !lineTrim.startsWith("#") && lineTrim.split("\t").length >= 7;
    })
    .map((line) => {
      const parts = line.split("\t");
      const name = parts[5]?.trim();
      const value = parts[6]?.trim();

      if (!name || !value || !/^[\x20-\x3A\x3C-\x7E]+$/.test(name) || !/^[\x20-\x3A\x3C-\x7E]+$/.test(value)) {
        return null;
      }

      return `${name}=${value}`;
    })
    .filter((cookie): cookie is string => cookie !== null);

  if (cookies.length === 0) {
    throw new CookieError("No valid cookies found. Please check your cookies file format or header string.");
  }

  return cookies.join("; ");
}

/**
 * Loads cookies from either an explicit file path, a raw cookie string, or GOOGLE_COOKIES environment variable.
 */
export function getCookieHeader(cookiePathOrString?: string): string {
  // 1. If explicit cookie content or string is passed and contains key=value (and not an existing file)
  if (cookiePathOrString && !fs.existsSync(cookiePathOrString) && cookiePathOrString.includes("=")) {
    return parseCookieContent(cookiePathOrString);
  }

  // 2. If explicit argument was provided (and it wasn't raw key=value content)
  if (cookiePathOrString) {
    if (fs.existsSync(cookiePathOrString)) {
      const data = fs.readFileSync(cookiePathOrString, "utf-8");
      return parseCookieContent(data);
    }
    throw new CookieError(`Cookies file not found at: ${cookiePathOrString}`);
  }

  // 3. Fallback to GOOGLE_COOKIES environment variable if set
  if (process.env.GOOGLE_COOKIES) {
    return parseCookieContent(process.env.GOOGLE_COOKIES);
  }

  // 4. Fallback to GOOGLE_COOKIES_PATH or default ./cookies.txt
  const targetPath = process.env.GOOGLE_COOKIES_PATH || "./cookies.txt";
  if (fs.existsSync(targetPath)) {
    const data = fs.readFileSync(targetPath, "utf-8");
    return parseCookieContent(data);
  }

  throw new CookieError(
    `Cookies file not found at: ${targetPath}. Please export your cookies from Play Books to cookies.txt or set GOOGLE_COOKIES environment variable.`
  );
}
