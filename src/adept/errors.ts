import { AppError, type AppErrorOptions } from '../ui/errors';

/** Errors from the built-in Adobe ADEPT implementation. */
export class AdeptError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { code: 'ADEPT_ERROR', ...options });
    this.name = new.target.name;
  }
}

export class AdeptKeyError extends AdeptError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, {
      code: 'ADEPT_KEY_ERROR',
      hint: 'Run `playbook setup` or point ADEPT_DIR at an activated Adobe device directory.',
      ...options,
    });
  }
}

export class AdeptActivationError extends AdeptError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, {
      code: 'ADEPT_ACTIVATION_ERROR',
      hint: 'Import an existing activation with `playbook activation import <file>` if Adobe rejects a new device.',
      ...options,
    });
  }
}

export class AdeptFulfillError extends AdeptError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, {
      code: 'ADEPT_FULFILL_ERROR',
      hint: 'Check that the Adobe activation is still valid and the ACSM has not expired.',
      ...options,
    });
  }
}

export class AdeptDecryptError extends AdeptError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, {
      code: 'ADEPT_DECRYPT_ERROR',
      hint: 'Make sure the book belongs to the same Adobe activation used to download it.',
      ...options,
    });
  }
}
