import fs from 'node:fs';
import path from 'node:path';
import type { CAC } from 'cac';
import { decryptAdeptEpub, decryptAdeptPdf, isAdeptEpub, isAdeptPdf, loadAdeptKey } from '../../adept';
import { AppError, logger } from '../../ui';
import { writeFileAtomic } from '../../utils/fs';
import { expandHome } from '../../utils/home';
import { runCommand } from '../run-command';

export interface DecryptOptions {
  output?: string;
  key?: string;
  force?: boolean;
}

export interface DecryptResult {
  input: string;
  output: string;
  format: 'epub' | 'pdf';
}

function defaultOutput(inputPath: string, format: 'epub' | 'pdf'): string {
  const parsed = path.parse(inputPath);
  return path.join(parsed.dir, `${parsed.name}_decrypted.${format}`);
}

/**
 * Decrypt an already-downloaded Adobe ADEPT EPUB/PDF using the built-in
 * TypeScript backend. This is also useful for files copied from another
 * machine or produced by another Adobe tool.
 */
export async function decryptCommand(input: string, options: DecryptOptions = {}): Promise<DecryptResult> {
  const inputPath = path.resolve(expandHome(input));
  if (!fs.existsSync(inputPath)) {
    throw new AppError(`File not found: ${inputPath}`, { code: 'FILE_NOT_FOUND' });
  }

  const data = new Uint8Array(fs.readFileSync(inputPath));

  let format: 'epub' | 'pdf';
  if (isAdeptEpub(data)) format = 'epub';
  else if (isAdeptPdf(data)) format = 'pdf';
  else {
    throw new AppError('This file is not an Adobe ADEPT EPUB/PDF.', {
      code: 'NOT_ADEPT_FILE',
      hint: 'The built-in backend only handles DRM-protected Adobe EPUB/PDF files.',
    });
  }

  const outputPath = path.resolve(expandHome(options.output ?? defaultOutput(inputPath, format)));
  if (fs.existsSync(outputPath) && !options.force) {
    throw new AppError(`Output already exists: ${outputPath}`, {
      code: 'OUTPUT_EXISTS',
      hint: 'Pass --force to overwrite it.',
    });
  }

  const key = loadAdeptKey({ keyPath: options.key });
  const result = format === 'epub' ? decryptAdeptEpub(data, key) : await decryptAdeptPdf(data, key);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileAtomic(outputPath, result);
  logger.success(`Decrypted ${format.toUpperCase()}: ${outputPath}`);

  return { input: inputPath, output: outputPath, format };
}

export function register(cli: CAC): void {
  cli
    .command('decrypt <file>', 'Decrypt an Adobe ADEPT EPUB/PDF with the built-in backend')
    .option('-o, --output <path>', 'Output file path')
    .option('--key <path>', 'Adobe private key (.der/PEM) instead of activation.xml')
    .option('-f, --force', 'Overwrite an existing output file')
    .example('playbook decrypt book.epub')
    .example('playbook decrypt book.pdf --output ~/Books/book.pdf')
    .action(async (file: string, options: DecryptOptions) => {
      await runCommand('Decrypt', () => decryptCommand(file, options));
    });
}
