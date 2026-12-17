/**
 * Centralized error hierarchy for the application.
 *
 * Every domain failure is an {@link AppError} carrying a stable machine
 * readable {@link AppErrorCode} plus structured `details` and an optional
 * `cause`. The CLI and storage layers can rely on these fields instead of
 * pattern-matching on message text.
 */

/** Stable, machine-readable error codes used across the codebase. */
export const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  STORAGE_ERROR: 'STORAGE_ERROR',
  CONFIG_ERROR: 'CONFIG_ERROR',
  USAGE_ERROR: 'USAGE_ERROR',
} as const);

export type AppErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** All error codes in declaration order, useful for exhaustiveness checks. */
export const ALL_ERROR_CODES: readonly AppErrorCode[] = Object.freeze(
  Object.values(ERROR_CODES) as AppErrorCode[],
);

export type ErrorDetails = Record<string, unknown>;

export interface AppErrorOptions {
  /** Underlying error that triggered this one, kept for diagnostics. */
  cause?: unknown;
}

/** Fallback code used when serializing a thrown value that is not an AppError. */
export const UNKNOWN_ERROR_CODE = 'UNKNOWN_ERROR' as const;

/** JSON-safe representation produced by {@link AppError.toJSON}. */
export interface SerializedAppError {
  readonly name: string;
  readonly code: AppErrorCode | typeof UNKNOWN_ERROR_CODE;
  readonly message: string;
  readonly details: ErrorDetails;
  readonly cause?: string;
}

function freezeDetails(details: unknown): ErrorDetails {
  if (details === null || typeof details !== 'object' || Array.isArray(details)) {
    return Object.freeze({});
  }
  return Object.freeze({ ...(details as ErrorDetails) });
}

function attachCause(target: AppError, options: AppErrorOptions | undefined): void {
  if (options !== undefined && options.cause !== undefined) {
    (target as { cause?: unknown }).cause = options.cause;
  }
}

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly details: ErrorDetails;
  declare readonly cause?: unknown;

  constructor(
    code: AppErrorCode,
    message: string,
    details: ErrorDetails = {},
    options: AppErrorOptions = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = freezeDetails(details);
    attachCause(this, options);
  }

  /** Safe JSON representation; never includes raw stack traces. */
  toJSON(): SerializedAppError {
    const payload: SerializedAppError = {
      name: this.name,
      code: this.code,
      message: this.message,
      details: { ...this.details },
    };
    if (this.cause !== undefined) {
      return { ...payload, cause: getErrorMessage(this.cause) };
    }
    return payload;
  }

  override toString(): string {
    return `${this.name} [${this.code}]: ${this.message}`;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('VALIDATION_ERROR', message, details);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('NOT_FOUND', message, details);
    this.name = 'NotFoundError';
  }
}

export class StorageError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('STORAGE_ERROR', message, details);
    this.name = 'StorageError';
  }
}

export class ConfigError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('CONFIG_ERROR', message, details);
    this.name = 'ConfigError';
  }
}

export class UsageError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('USAGE_ERROR', message, details);
    this.name = 'UsageError';
  }
}
