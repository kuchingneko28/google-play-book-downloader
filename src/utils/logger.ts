const useColor =
  Boolean(process.stdout.isTTY) &&
  !process.env.NO_COLOR &&
  process.env.TERM !== "dumb";

function paint(code: string, text: string): string {
  return useColor ? `\x1b[${code}m${text}\x1b[0m` : text;
}

const dim = (text: string): string => paint("2", text);
const bold = (text: string): string => paint("1", text);
const cyan = (text: string): string => paint("36", text);
const green = (text: string): string => paint("32", text);
const yellow = (text: string): string => paint("33", text);
const red = (text: string): string => paint("31", text);

const BAR_WIDTH = 20;

let activeProgress: { current: number; total: number; label: string } | null =
  null;

function writeLine(text: string): void {
  if (activeProgress) {
    process.stdout.write("\r\x1b[K");
  }
  process.stdout.write(`${text}\n`);
  if (activeProgress) {
    renderProgress();
  }
}

function progressText(current: number, total: number, label: string): string {
  const percent = total > 0 ? Math.round((current / total) * 100) : 0;
  const ratio = total > 0 ? current / total : 0;
  const filled = Math.min(BAR_WIDTH, Math.round(ratio * BAR_WIDTH));
  const bar = `${"█".repeat(filled)}${"░".repeat(BAR_WIDTH - filled)}`;
  return `  [${bar}] ${current}/${total} ${String(percent).padStart(3)}%  ${label}`;
}

function renderProgress(): void {
  if (!activeProgress) return;

  const { current, total, label } = activeProgress;
  const columns = process.stdout.columns || 80;
  const text = progressText(current, total, label);
  const clipped =
    text.length > columns - 1 ? `${text.slice(0, columns - 2)}…` : text;
  process.stdout.write(`\r\x1b[K${dim(clipped)}`);
}

function writeMilestone(current: number, total: number, label: string): void {
  writeLine(dim(progressText(current, total, label)));
}

export function intro(title: string): void {
  writeLine(bold(title));
}

export function outro(message: string): void {
  writeLine("");
  writeLine(`${green("✓")} ${message}`);
}

export async function withSpinner<T>(
  label: string,
  task: () => Promise<T>,
): Promise<T> {
  const text = label.replace(/\.\.\.$/, "");

  if (logger.showDebug) {
    try {
      const result = await task();
      writeLine(`  ${green("✓")} ${text}`);
      return result;
    } catch (error) {
      writeLine(`  ${red("✗")} ${text}`);
      throw error;
    }
  }

  if (!process.stdout.isTTY) {
    writeLine(`  ${text}...`);
    try {
      const result = await task();
      writeLine(`  ${green("✓")} ${text}`);
      return result;
    } catch (error) {
      writeLine(`  ${red("✗")} ${text}`);
      throw error;
    }
  }

  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let frame = 0;

  process.stdout.write(`  ${frames[frame]} ${text}...`);
  const timer = setInterval(() => {
    frame = (frame + 1) % frames.length;
    process.stdout.write(`\r\x1b[K  ${frames[frame]} ${text}...`);
  }, 80);

  try {
    const result = await task();
    clearInterval(timer);
    process.stdout.write(`\r\x1b[K  ${green("✓")} ${text}\n`);
    return result;
  } catch (error) {
    clearInterval(timer);
    process.stdout.write(`\r\x1b[K  ${red("✗")} ${text}\n`);
    throw error;
  }
}

export type Detail = [label: string, value: string | number | undefined];

export const logger = {
  showDebug: false,

  heading: (message: string): void => {
    writeLine("");
    writeLine(bold(message));
  },

  blank: (): void => {
    writeLine("");
  },

  info: (message: string): void => {
    writeLine(`  ${message}`);
  },

  meta: (message: string): void => {
    writeLine(dim(message));
  },

  success: (message: string): void => {
    writeLine(`${green("✓")} ${message}`);
  },

  warn: (message: string): void => {
    writeLine(`${yellow("!")} ${message}`);
  },

  error: (message: string): void => {
    writeLine(`${red("✗")} ${message}`);
  },

  step: (message: string): void => {
    writeLine(`${cyan("›")} ${message}`);
  },

  debug: (message: string): void => {
    if (logger.showDebug) {
      writeLine(dim(`  · ${message}`));
    }
  },

  details: (entries: Detail[]): void => {
    if (entries.length === 0) return;

    const width = Math.max(...entries.map(([label]) => label.length));
    for (const [label, value] of entries) {
      writeLine(`  ${dim(label.padEnd(width))}  ${value ?? "Unknown"}`);
    }
  },

  progress: (current: number, total: number, label: string): void => {
    if (logger.showDebug) {
      if (current === total) {
        writeMilestone(current, total, label);
      }
      return;
    }

    if (!process.stdout.isTTY) {
      const step = Math.max(1, Math.ceil(total / 5));
      if (current === total || current === 1 || current % step === 0) {
        writeMilestone(current, total, label);
      }
      return;
    }

    activeProgress = { current, total, label };
    renderProgress();
  },

  clearProgress: (): void => {
    if (!activeProgress) return;
    process.stdout.write("\n");
    activeProgress = null;
  },
};
