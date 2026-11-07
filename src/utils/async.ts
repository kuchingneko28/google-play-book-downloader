import { logger } from "./logger";

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function concurrentMap<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
  onError?: (error: unknown, item: T, index: number) => void,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let currentIndex = 0;

  async function worker(): Promise<void> {
    while (currentIndex < items.length) {
      const idx = currentIndex++;
      try {
        results[idx] = await fn(items[idx], idx);
      } catch (err) {
        if (onError) {
          onError(err, items[idx], idx);
        } else {
          throw err;
        }
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}

export interface FetchRetryOptions extends RequestInit {
  maxRetries?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  retryOnStatus?: number[];
}

const DEFAULT_RETRYABLE_STATUS = [408, 429, 500, 502, 503, 504];

/**
 * Enhanced fetch with intelligent exponential backoff, rate-limit awareness, and Retry-After support.
 */
export async function fetchWithRetry(
  url: string,
  options?: FetchRetryOptions,
): Promise<Response> {
  const maxRetries = options?.maxRetries ?? 3;
  const initialDelayMs = options?.initialDelayMs ?? 1000;
  const maxDelayMs = options?.maxDelayMs ?? 10000;
  const retryStatuses = options?.retryOnStatus ?? DEFAULT_RETRYABLE_STATUS;

  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, options);

      // If successful or non-retryable status (like 404 or 401/403 which won't resolve on retry), return directly
      if (response.ok || !retryStatuses.includes(response.status)) {
        return response;
      }

      // If we exhausted retries, return the final response
      if (attempt === maxRetries) {
        return response;
      }

      lastError = new Error(`HTTP ${response.status}: ${response.statusText}`);
      logger.debug(
        `Request failed with HTTP ${response.status}; retrying ` +
          `(attempt ${attempt + 1}/${maxRetries + 1})`,
      );

      // Inspect Retry-After header if present
      const retryAfterHeader = response.headers.get("retry-after");
      let waitMs = initialDelayMs * Math.pow(2, attempt);

      if (retryAfterHeader) {
        const parsedSeconds = parseInt(retryAfterHeader, 10);
        if (!isNaN(parsedSeconds) && parsedSeconds > 0) {
          waitMs = parsedSeconds * 1000;
        }
      }

      // Add jitter to avoid thundering herd
      const jitter = Math.random() * 200;
      const finalWait = Math.min(waitMs + jitter, maxDelayMs);

      await delay(finalWait);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt === maxRetries) throw lastError;

      logger.debug(
        `Request error: ${lastError.message}; retrying ` +
          `(attempt ${attempt + 1}/${maxRetries + 1})`,
      );

      const waitMs = Math.min(
        initialDelayMs * Math.pow(2, attempt) + Math.random() * 200,
        maxDelayMs,
      );
      await delay(waitMs);
    }
  }

  throw lastError!;
}
