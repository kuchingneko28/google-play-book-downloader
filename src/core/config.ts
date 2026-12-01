import type { RequestedFormat } from '../api/types';
import { getDownloadsDir, getTempDir } from '../utils/paths';

export interface RuntimeOptions {
  cookies?: string;
  format: RequestedFormat;
  concurrency: number;
  pace: number;
}

export interface RuntimePaths {
  outputDir: string;
  tempDir: string;
}

function numberFromEnv(name: string, fallback: number, minimum: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback;
}

function formatFromEnv(): RequestedFormat {
  const raw = process.env.PLAYBOOK_FORMAT;
  return raw === 'pdf' || raw === 'epub' || raw === 'auto' ? raw : 'auto';
}

/** Resolve cookie source and download defaults shared by every command. */
export function getRuntimeOptions(): RuntimeOptions {
  return {
    cookies: process.env.PLAYBOOK_COOKIES || undefined,
    format: formatFromEnv(),
    concurrency: numberFromEnv('PLAYBOOK_CONCURRENCY', 2, 1),
    pace: numberFromEnv('PLAYBOOK_PACE', 300, 0),
  };
}

/** Resolve output directories only when a command actually needs them. */
export function getRuntimePaths(): RuntimePaths {
  return {
    outputDir: getDownloadsDir(),
    tempDir: getTempDir(),
  };
}
