import type { CAC } from 'cac';
import fs from 'node:fs';
import path from 'node:path';
import { getAdeptDir, loadAdeptActivation } from '../../adept';
import { fetchLibrary, hasLibraryAuth } from '../../api/library';
import { cookieValue, ensureCookieHeader, getCookieHeader, resolveCookieSource } from '../../utils/cookie';
import { ensureDirectory, playbookHome } from '../../utils/home';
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
      detail: `${label}: missing ${missing.join(', ')} — run \`playbook auth\``,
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
    return {
      name: 'Cookies',
      status: 'fail',
      detail: `Missing (${source.value}) — run \`playbook auth\``,
    };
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

function checkAdobeActivation(): DoctorCheck {
  try {
    const activation = loadAdeptActivation();
    return {
      name: 'Adobe activation',
      status: 'ok',
      detail: `${activation.directory} · ${activation.userUUID ?? 'unknown user'}`,
    };
  } catch (error) {
    return {
      name: 'Adobe activation',
      status: 'warn',
      detail: `${error instanceof Error ? error.message : String(error)} — run \`playbook setup\` or \`activation import\``,
    };
  }
}

function checkActivationPermissions(): DoctorCheck | null {
  if (process.platform === 'win32') return null;

  const directory = getAdeptDir();
  if (!fs.existsSync(directory)) return null;

  const exposed = ['activation.xml', 'devicesalt'].filter((file) => {
    const target = path.join(directory, file);
    try {
      return fs.existsSync(target) && (fs.statSync(target).mode & 0o077) !== 0;
    } catch {
      return false;
    }
  });

  return {
    name: 'Activation perms',
    status: exposed.length === 0 ? 'ok' : 'warn',
    detail:
      exposed.length === 0 ? directory : `${exposed.join(', ')} readable by others — chmod 600 these files`,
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
        detail: 'SAPISID missing — run `playbook auth`',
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
      detail: rejected ? 'Cookies rejected — run `playbook auth`' : `Could not verify: ${details.message}`,
    };
  }
}

export async function doctorCommand(): Promise<DoctorResult> {
  // On a fresh machine this imports browser cookies before the checks run.
  // Failures are reported by the Cookies check below.
  try {
    await ensureCookieHeader();
  } catch {
    // checkCookies() produces the user-facing explanation.
  }

  const cookies = checkCookies();
  const library: DoctorCheck =
    cookies.status === 'fail'
      ? { name: 'Library API', status: 'warn', detail: 'Skipped — fix cookies first' }
      : isInteractive() && !isJson()
        ? await withSpinner('Checking Google account...', checkLibraryAuth, 'Account check finished')
        : await checkLibraryAuth();

  const activationPermissions = checkActivationPermissions();

  const checks: DoctorCheck[] = [
    cookies,
    library,
    checkAdobeActivation(),
    ...(activationPermissions ? [activationPermissions] : []),
    {
      name: 'Playbook home',
      status: 'ok',
      detail: ensureDirectory(playbookHome()),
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
    .command('doctor', 'Check cookies, Adobe activation, and paths')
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
