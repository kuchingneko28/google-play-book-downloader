import type { CAC } from 'cac';
import { createAnonymousActivation, getAdeptDir, loadAdeptActivation } from '../../adept';
import { CookieError } from '../../core/errors';
import { ensureCookieHeader, resolveCookieSource } from '../../utils/cookie';
import { logger } from '../../ui';
import { authCommand, type AuthResult } from './auth';
import { doctorCommand, type DoctorResult } from './doctor';
import { runCommand } from '../run-command';

export interface SetupOptions {
  force?: boolean;
}

export interface SetupAdobe {
  ready: boolean;
  message: string;
  directory: string;
  created: boolean;
}

export interface SetupResult {
  auth: AuthResult;
  adobe: SetupAdobe;
  doctor: DoctorResult;
}

/**
 * One command for a fresh machine: import browser cookies and prepare an
 * Adobe activation, then print the same health checks as `playbook doctor`.
 */
export async function setupCommand(options: SetupOptions = {}): Promise<SetupResult> {
  let auth: AuthResult | undefined;
  let authError: unknown;

  try {
    auth = await authCommand();
  } catch (error) {
    try {
      const header = await ensureCookieHeader();
      const source = resolveCookieSource();
      auth = {
        path: source.kind === 'file' ? source.value : '(inline cookie header)',
        cookies: header.split(';').length,
      };
      logger.info('Using available Google cookies.');
    } catch {
      authError = error;
      logger.warn(
        `Could not import browser cookies: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  let adobe: SetupAdobe;
  try {
    loadAdeptActivation();
    adobe = {
      ready: true,
      message: 'Adobe activation is already available.',
      directory: getAdeptDir(),
      created: false,
    };
  } catch {
    try {
      const created = await createAnonymousActivation({
        force: options.force,
        onProgress: (message) => logger.info(message),
      });
      adobe = {
        ready: true,
        message: 'Created an anonymous Adobe activation.',
        directory: created.directory,
        created: true,
      };
    } catch (error) {
      adobe = {
        ready: false,
        message: error instanceof Error ? error.message : String(error),
        directory: getAdeptDir(),
        created: false,
      };
    }
  }

  if (adobe.ready) {
    logger.success(adobe.message);
  } else {
    logger.warn(`Adobe activation is not ready: ${adobe.message}`);
    logger.hint('Import an activation from another machine with `playbook activation import <file>`.');
  }

  const doctor = await doctorCommand();

  if (!adobe.ready) process.exitCode = 1;

  if (!auth) {
    if (authError instanceof CookieError) throw authError;
    throw new CookieError('Setup could not prepare cookies.', {
      hint: 'Run `playbook auth --browser <name>` after signing in to Google Play Books in that browser.',
      cause: authError,
    });
  }

  return { auth, adobe, doctor };
}

export function register(cli: CAC): void {
  cli
    .command('setup', 'Prepare cookies and Adobe support in one step')
    .alias('init')
    .option('-f, --force', 'Overwrite an invalid or partial Adobe activation')
    .example('playbook setup')
    .example('playbook setup --force')
    .action(async (options: SetupOptions) => {
      await runCommand('Setup', () => setupCommand(options));
    });
}
