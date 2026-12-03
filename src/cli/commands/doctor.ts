import type { CAC } from 'cac';
import fs from 'node:fs';
import { fetchLibrary, hasLibraryAuth } from '../../api/library';
import {
  findAcsmDownloader,
  findAdeptActivate,
  findAdeptDir,
  findAdeptRemove,
  findCookieHook,
} from '../../utils/adobe';
import { cookieValue, getCookieHeader, resolveCookieSource } from '../../utils/cookie';
import { getDownloadsDir, getTempDir } from '../../utils/paths';
import { AppError, describeError, isInteractive, isJson, logger, style, withSpinner } from '../../ui';
import { runCommand } from '../run-command';

const log = logger.scope('doctor');

export interface DoctorCheck {
  name: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
}

export interface DoctorResult {
  healthy: boolean;
  checks: DoctorCheck[];
}

function cookieSummary(label: string): DoctorCheck {
  let header: string;

  try {
    header = getCookieHeader();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { name: 'Cookies', status: 'fail', detail: `${label}: ${message}` };
  }

  const hasSapisid =
    cookieValue(header, 'SAPISID') ||
    cookieValue(header, '__Secure-3PAPISID') ||
    cookieValue(header, '__Secure-1PAPISID');
  const missing = ['SID', 'SSID'].filter((name) => !cookieValue(header, name));
  if (!hasSapisid) missing.unshift('SAPISID');

  if (missing.length > 0) {
    return {
      name: 'Cookies',
      status: 'warn',
      detail: `${label}: missing ${missing.join(', ')} — re-export from play.google.com/books`,
    };
  }

  return { name: 'Cookies', status: 'ok', detail: `${label} (${header.split(';').length} cookies)` };
}

function checkCookies(): DoctorCheck {
  const source = resolveCookieSource();

  if (source.kind === 'inline') {
    return cookieSummary('Inline cookie header');
  }

  if (!fs.existsSync(source.value)) {
    return { name: 'Cookies', status: 'fail', detail: `Missing (${source.value})` };
  }

  const summary = cookieSummary(source.value);
  if (summary.status !== 'ok') return summary;

  if (process.platform !== 'win32') {
    const mode = fs.statSync(source.value).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      return {
        name: 'Cookies',
        status: 'warn',
        detail: `${source.value} (mode ${mode.toString(8)} — chmod 600 recommended)`,
      };
    }
  }

  return summary;
}

function checkCookieHook(): DoctorCheck {
  if (process.platform === 'win32') {
    return {
      name: 'Cookie hook',
      status: 'ok',
      detail: 'Not required on Windows (patched libgourou reads ADEPT_COOKIE_FILE)',
    };
  }

  const hook = findCookieHook();
  return hook
    ? { name: 'Cookie hook', status: 'ok', detail: hook }
    : {
        name: 'Cookie hook',
        status: 'warn',
        detail: 'Missing — ACSM fulfillment may hit HTTP 429 (run `bun run setup`)',
      };
}

function checkDirectory(name: string, resolve: () => string): DoctorCheck {
  try {
    const directory = resolve();
    fs.accessSync(directory, fs.constants.W_OK);
    return { name, status: 'ok', detail: directory };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { name, status: 'fail', detail: message };
  }
}

async function checkLibraryAuth(): Promise<DoctorCheck> {
  try {
    const header = getCookieHeader();
    if (!hasLibraryAuth(header)) {
      return {
        name: 'Library API',
        status: 'fail',
        detail: 'SAPISID missing — re-export fresh cookies',
      };
    }

    const books = await fetchLibrary(header, { maxRetries: 0, timeoutMs: 10_000 });
    return {
      name: 'Library API',
      status: 'ok',
      detail: `${books.length} ${books.length === 1 ? 'book' : 'books'} reachable`,
    };
  } catch (error) {
    const details = describeError(error);
    const rejected = details.code === 'COOKIES_REJECTED';
    return {
      name: 'Library API',
      status: rejected ? 'fail' : 'warn',
      detail: rejected
        ? 'Cookies rejected — re-export from play.google.com/books'
        : `Could not verify: ${details.message}`,
    };
  }
}

export async function doctorCommand(): Promise<DoctorResult> {
  const adeptRemove = findAdeptRemove();
  const adeptActivate = findAdeptActivate();
  const acsmDownloader = findAcsmDownloader();
  const adeptDir = findAdeptDir();

  const cookies = checkCookies();
  const library: DoctorCheck =
    cookies.status === 'fail'
      ? { name: 'Library API', status: 'warn', detail: 'Skipped — fix cookies first' }
      : isInteractive() && !isJson()
        ? await withSpinner('Checking Google account...', checkLibraryAuth, 'Account check finished')
        : await checkLibraryAuth();

  const checks: DoctorCheck[] = [
    cookies,
    library,
    {
      name: 'ACSM fulfill',
      status: acsmDownloader ? 'ok' : 'warn',
      detail: acsmDownloader ?? 'Missing (run `bun run setup` or set LIBGOUROU_URL)',
    },
    {
      name: 'Adept remove',
      status: adeptRemove ? 'ok' : 'warn',
      detail: adeptRemove ?? 'Missing (run `bun run setup` or set LIBGOUROU_URL)',
    },
    checkCookieHook(),
    {
      name: 'Adept activate',
      status: adeptActivate ? 'ok' : 'warn',
      detail: adeptActivate ?? 'Missing (needed only to activate a device)',
    },
    {
      name: 'Adept device',
      status: adeptDir ? 'ok' : 'warn',
      detail: adeptDir ?? 'Not activated (run adept_activate)',
    },
    checkDirectory('Output dir', getDownloadsDir),
    checkDirectory('Temp dir', getTempDir),
    { name: 'Bun', status: 'ok', detail: Bun.version },
    { name: 'Platform', status: 'ok', detail: `${process.platform}-${process.arch}` },
  ];

  if (!isJson()) {
    logger.step('Checks');
    for (const check of checks) {
      const color = check.status === 'ok' ? style.green : check.status === 'warn' ? style.yellow : style.red;
      logger.kv(check.name, color(check.detail));
    }
  }

  log.debug(`platform: ${process.platform}-${process.arch}`);

  return {
    healthy: checks.every((check) => check.status !== 'fail'),
    checks,
  };
}

export function register(cli: CAC): void {
  cli
    .command('doctor', 'Check cookies, account access, libgourou, and paths')
    .example('playbook doctor')
    .example('playbook doctor --json')
    .action(async () => {
      await runCommand('Doctor', async () => {
        const result = await doctorCommand();
        if (!result.healthy) {
          if (isJson()) {
            process.exitCode = 1;
            return result;
          }
          throw new AppError('Doctor found problems.', {
            hint: 'Fix the failed checks above.',
          });
        }
        return result;
      });
    });
}
