#!/usr/bin/env bun
import { cac } from 'cac';
import { registerCommands } from './cli/commands';
import { configureTerminal, isJson, logger, printJson, redact, setQuiet, setVerbose } from './ui';
import packageJson from '../package.json';

const cli = cac('playbook');

// `playbook library | head` closes stdout early; treat EPIPE as a normal exit.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') process.exit(0);
    throw error;
  });
}

cli.usage('<command> [options]');
cli.option('--verbose', 'Enable verbose logging');
cli.option('--quiet', 'Only show warnings and errors');
cli.option('--json', 'Machine-readable JSON output');
cli.option('--non-interactive', 'Disable interactive prompts');
cli.option('--cookies <path>', 'Cookies file path or raw cookie string');
cli.option('--output <dir>', 'Directory for downloaded books');
cli.option('--temp <dir>', 'Directory for temporary files');
cli.option('--home <dir>', 'Playbook data directory (default: ./.playbook)');
registerCommands(cli);
cli.example('playbook setup');
cli.example('playbook download ABC123XYZ');
cli.example('playbook decrypt book.epub');
cli.example('playbook library');
cli.example('playbook info ABC123XYZ --json');
cli.example('playbook download ABC123XYZ --format epub --output ~/Books');
cli.example('playbook doctor');

cli.help();
cli.version(packageJson.version);

interface GlobalOptions {
  verbose?: boolean;
  quiet?: boolean;
  json?: boolean;
  nonInteractive?: boolean;
  cookies?: string;
  output?: string;
  temp?: string;
  home?: string;
  help?: boolean;
  version?: boolean;
}

interface ParsedCli {
  args: string[];
  options: GlobalOptions;
}

/** Read `--flag value` or `--flag=value` before cac runs command actions. */
function argvValue(flag: string): string | undefined {
  const equals = process.argv.find((arg) => arg.startsWith(`${flag}=`));
  if (equals) return equals.slice(flag.length + 1);
  const index = process.argv.indexOf(flag);
  const value = index === -1 ? undefined : process.argv[index + 1];
  return value && !value.startsWith('-') ? value : undefined;
}

// Set this before cli.parse(): command actions run during parse, and the
// logger must know its mode before a command writes its first line.
setVerbose(process.argv.includes('--verbose'));
setQuiet(process.argv.includes('--quiet'));
if (process.argv.includes('--json')) configureTerminal({ mode: 'json' });
if (process.argv.includes('--non-interactive')) {
  configureTerminal({ interactive: false });
  process.env.PLAYBOOK_NO_INPUT = '1';
}

const cookiesArg = argvValue('--cookies');
if (cookiesArg) process.env.PLAYBOOK_COOKIES = cookiesArg;
const outputArg = argvValue('--output');
if (outputArg) process.env.PLAYBOOK_OUTPUT_DIR = outputArg;
const tempArg = argvValue('--temp');
if (tempArg) process.env.PLAYBOOK_TEMP_DIR = tempArg;
const homeArg = argvValue('--home');
if (homeArg) process.env.PLAYBOOK_HOME = homeArg;

try {
  const parsed = cli.parse() as ParsedCli;
  if (parsed.options.verbose) setVerbose(true);
  if (parsed.options.quiet) setQuiet(true);
  if (parsed.options.json) configureTerminal({ mode: 'json' });
  if (parsed.options.nonInteractive) {
    configureTerminal({ interactive: false });
    process.env.PLAYBOOK_NO_INPUT = '1';
  }
  if (typeof parsed.options.cookies === 'string') process.env.PLAYBOOK_COOKIES = parsed.options.cookies;
  if (typeof parsed.options.output === 'string') process.env.PLAYBOOK_OUTPUT_DIR = parsed.options.output;
  if (typeof parsed.options.temp === 'string') process.env.PLAYBOOK_TEMP_DIR = parsed.options.temp;
  if (typeof parsed.options.home === 'string') process.env.PLAYBOOK_HOME = parsed.options.home;

  if (!cli.matchedCommand && !parsed.options.help && !parsed.options.version) {
    const command = parsed.args[0];
    if (command) {
      const message = `Unknown command: ${command}`;
      const hint = 'Run `playbook --help` to see available commands.';
      if (isJson()) printJson({ error: { message, hint, code: 'UNKNOWN_COMMAND' } });
      logger.error(message);
      logger.hint(hint);
      process.exitCode = 1;
    } else {
      cli.outputHelp();
    }
  }
} catch (err: unknown) {
  // cac throws synchronously for bad usage (unknown option, missing arg).
  const message = err instanceof Error ? err.message : String(err);
  if (isJson()) printJson({ error: { message: redact(message), hint: null, code: 'INVALID_USAGE' } });
  logger.error(message);
  process.exitCode = 1;
}
