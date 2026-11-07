import { cac } from "cac";
import fs from "fs";
import path from "path";
import { runBook } from "./app";
import { runWizard } from "./wizard";
import { DownloaderError } from "./errors";
import { intro, logger, outro } from "./utils/logger";
import { RequestedFormat } from "./types";

const VERSION = "2.1.0";

interface CliOptions {
  format: string;
  cookies?: string;
  output: string;
  temp: string;
  pace: string;
  concurrency: string;
  verbose?: boolean;
  metadataOnly?: boolean;
  info?: boolean;
  keepTemp?: boolean;
  force?: boolean;
  overwrite?: boolean;
  interactive?: boolean;
}

async function handle(
  bookIdArg: string | undefined,
  options: CliOptions,
  cli: ReturnType<typeof cac>,
): Promise<void> {
  let bookId = bookIdArg?.trim();
  let format = options.format as RequestedFormat;
  let concurrency = parseInteger(options.concurrency, 2, "Concurrency", 1);
  let wizardUsed = false;

  if (!bookId && !process.stdin.isTTY) {
    cli.outputHelp();
    return;
  }

  if (!bookId || options.interactive) {
    if (!process.stdin.isTTY) {
      throw new DownloaderError(
        "Interactive mode requires a terminal. Pass a book ID instead.",
      );
    }

    const wizard = await runWizard({
      bookId,
      format,
      concurrency,
    });

    if (!wizard) return;

    bookId = wizard.bookId;
    format = wizard.format;
    concurrency = wizard.concurrency;
    wizardUsed = true;
  }

  if (!bookId) {
    throw new DownloaderError("A Google Play Books volume ID is required.");
  }

  if (!isFormat(format)) {
    throw new DownloaderError(
      `Invalid format '${format}'. Use pdf, epub, or auto.`,
    );
  }

  const pace = parseInteger(options.pace, 300, "Pace", 0);
  const outputDir = path.resolve(options.output);
  const tempDir = path.resolve(options.temp);
  const keepTemp = Boolean(options.keepTemp);
  const overwrite = Boolean(options.overwrite ?? options.force);
  const mode = options.metadataOnly
    ? "metadata"
    : options.info
      ? "info"
      : "download";

  if (!wizardUsed) intro(`playbook ${VERSION}`);
  logger.debug(`Book ID: ${bookId}`);

  const cleanup = createTempCleanup(tempDir, bookId, keepTemp);
  process.once("SIGINT", cleanup);
  process.once("SIGTERM", cleanup);

  try {
    await runBook({
      bookId,
      format,
      mode,
      cookies: options.cookies,
      outputDir,
      tempDir,
      pace,
      concurrency,
      verbose: Boolean(options.verbose),
      keepTemp,
      overwrite,
    });

    if (mode === "info") {
      outro("Book info fetched successfully.");
    } else if (mode === "metadata") {
      outro("Metadata extraction completed.");
    }
  } finally {
    process.off("SIGINT", cleanup);
    process.off("SIGTERM", cleanup);
  }
}

function createTempCleanup(
  tempDir: string,
  bookId: string,
  keepTemp: boolean,
): () => void {
  return () => {
    if (!keepTemp) {
      try {
        fs.rmSync(path.join(tempDir, bookId), {
          recursive: true,
          force: true,
        });
      } catch {
        // Best effort on interruption.
      }
    }
    process.exit(130);
  };
}

function parseInteger(
  value: string | undefined,
  fallback: number,
  name: string,
  minimum: number,
): number {
  if (value === undefined || value === "") return fallback;

  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed < minimum) {
    throw new DownloaderError(
      `${name} must be an integer greater than or equal to ${minimum}.`,
    );
  }
  return parsed;
}

function isFormat(value: string): value is RequestedFormat {
  return value === "pdf" || value === "epub" || value === "auto";
}

export async function main(): Promise<void> {
  const cli = cac("playbook");

  cli
    .command("[book-id]", "Download a purchased Google Play Book")
    .option("-f, --format <format>", "Output format: pdf, epub, or auto", {
      default: "auto",
    })
    .option(
      "-c, --cookies <path>",
      "Path to cookies.txt or a raw cookie string",
      { default: "./cookies.txt" },
    )
    .option("-o, --output <dir>", "Directory for downloaded books", {
      default: "./downloads",
    })
    .option("-t, --temp <dir>", "Directory for temporary files", {
      default: "./temp",
    })
    .option("-p, --pace <ms>", "Delay between sequential requests", {
      default: "300",
    })
    .option("-n, --concurrency <n>", "Concurrent downloads", {
      default: "2",
    })
    .option("-v, --verbose", "Enable debug logging", { default: false })
    .option("-m, --metadata-only", "Save metadata and TOC only", {
      default: false,
    })
    .option("-i, --info", "Show book information without downloading", {
      default: false,
    })
    .option("--keep-temp", "Keep temporary decrypted files", {
      default: false,
    })
    .option("--force, --overwrite", "Overwrite an existing download", {
      default: false,
    })
    .option("--interactive", "Force the interactive wizard", {
      default: false,
    })
    .action(async (bookIdArg: string | undefined, options: CliOptions) => {
      try {
        await handle(bookIdArg, options, cli);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof DownloaderError) {
          logger.error(`[${error.name}] ${message}`);
        } else {
          logger.error(`Execution failed: ${message}`);
        }
        process.exitCode = 1;
      }
    });

  cli.help();
  cli.version(VERSION, "-V, --version");
  cli.parse();
}

process.on("unhandledRejection", (reason) => {
  const message = reason instanceof Error ? reason.message : String(reason);
  logger.error(`Unhandled rejection: ${message}`);
  process.exitCode = 1;
});

process.on("uncaughtException", (error) => {
  logger.error(`Uncaught exception: ${error.message}`);
  process.exitCode = 1;
});

if (import.meta.main) {
  main();
}
