/**
 * Fetch wrapper with a timeout, exponential backoff, and Retry-After support.
 *
 * Non-retryable statuses (404, 401, 403, ...) are returned immediately so the
 * caller can turn them into a typed HTTP error.
 */

import { logger } from '../ui';
import { delay } from '../utils/async';

export interface FetchRetryOptions extends RequestInit {
  maxRetries?: number;
  timeoutMs?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  retryOnStatus?: number[];
}

const DEFAULT_RETRYABLE_STATUS = [408, 429, 500, 502, 503, 504];
const DEFAULT_TIMEOUT_MS = 30_000;
const log = logger.scope('http');

export async function fetchWithRetry(url: string, options: FetchRetryOptions = {}): Promise<Response> {
  const {
    maxRetries = 3,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    initialDelayMs = 1000,
    maxDelayMs = 10_000,
    retryOnStatus = DEFAULT_RETRYABLE_STATUS,
    ...init
  } = options;

  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
      const response = await fetch(url, { ...init, signal });

      if (response.ok || !retryOnStatus.includes(response.status)) {
        return response;
      }

      if (attempt === maxRetries) {
        return response;
      }

      lastError = new Error(`HTTP ${response.status}: ${response.statusText}`);
      log.debug(
        `Request failed with HTTP ${response.status}; retrying (attempt ${attempt + 1}/${maxRetries + 1})`,
      );

      const retryAfterHeader = response.headers.get('retry-after');
      let waitMs = initialDelayMs * Math.pow(2, attempt);

      if (retryAfterHeader) {
        const seconds = parseInt(retryAfterHeader, 10);
        if (!Number.isNaN(seconds) && seconds > 0) waitMs = seconds * 1000;
      }

      // Jitter avoids a thundering herd when several downloads retry together.
      const jitter = Math.random() * 200;
      await delay(Math.min(waitMs + jitter, maxDelayMs));
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt === maxRetries) throw lastError;

      log.debug(`Request error: ${lastError.message}; retrying (attempt ${attempt + 1}/${maxRetries + 1})`);
      await delay(Math.min(initialDelayMs * Math.pow(2, attempt) + Math.random() * 200, maxDelayMs));
    }
  }

  throw lastError ?? new Error(`Request failed: ${url}`);
}
