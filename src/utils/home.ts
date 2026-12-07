import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * One predictable place for everything playbook owns: cookies, temporary
 * files, and the Adobe activation. Project-local by default, with
 * `PLAYBOOK_HOME` for a fixed location.
 */
export function playbookHome(): string {
  const override = process.env.PLAYBOOK_HOME;
  if (override) return path.resolve(expandHome(override));

  // Project-local by default: cookies, temp files, and the Adobe activation
  // stay next to the checkout instead of being scattered through ~/.config.
  return path.join(process.cwd(), '.playbook');
}

/** Cookies imported from a browser or saved by `playbook auth`. */
export function playbookCookiesPath(): string {
  return path.join(playbookHome(), 'cookies.txt');
}

/** Small JSON file remembering which browser/profile last provided cookies. */
export function playbookAuthMetadataPath(): string {
  return path.join(playbookHome(), 'auth.json');
}

/** Long-lived temporary downloads can be resumed between runs. */
export function playbookTempDir(): string {
  return path.join(playbookHome(), 'temp');
}

/**
 * Adobe activation files. They live inside the playbook home by default, not
 * in `~/.config`, so a project-local `PLAYBOOK_HOME` keeps everything together.
 */
export function defaultAdeptDir(): string {
  return path.join(playbookHome(), 'adept');
}

/** Expand a leading `~` in user-provided paths. */
export function expandHome(input: string): string {
  if (input === '~') return os.homedir();
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return path.join(os.homedir(), input.slice(2));
  }
  return input;
}

export function ensureDirectory(directory: string, mode = 0o700): string {
  fs.mkdirSync(directory, { recursive: true, mode });
  return directory;
}
