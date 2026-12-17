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
  constructor(message: string, details: ErrorDetails = {}, options: AppErrorOptions = {}) {
    super(ERROR_CODES.VALIDATION_ERROR, message, details, options);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, details: ErrorDetails = {}, options: AppErrorOptions = {}) {
    super(ERROR_CODES.NOT_FOUND, message, details, options);
    this.name = 'NotFoundError';
  }
}

export class StorageError extends AppError {
  constructor(message: string, details: ErrorDetails = {}, options: AppErrorOptions = {}) {
    super(ERROR_CODES.STORAGE_ERROR, message, details, options);
    this.name = 'StorageError';
  }
}

export class ConfigError extends AppError {
  constructor(message: string, details: ErrorDetails = {}, options: AppErrorOptions = {}) {
    super(ERROR_CODES.CONFIG_ERROR, message, details, options);
    this.name = 'ConfigError';
  }
}

export class UsageError extends AppError {
  constructor(message: string, details: ErrorDetails = {}, options: AppErrorOptions = {}) {
    super(ERROR_CODES.USAGE_ERROR, message, details, options);
    this.name = 'UsageError';
  }
}

/** Type guard for {@link AppError} instances (works across subclass boundaries). */
export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/** Type guard for valid error codes. */
export function isAppErrorCode(value: unknown): value is AppErrorCode {
  return typeof value === 'string' && (ALL_ERROR_CODES as readonly string[]).includes(value);
}

/** Extract a human-readable message from any thrown value. */
export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

/** Extract an error code from any thrown value, if present. */
export function getErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/**
 * Ensure a thrown value is an {@link AppError}. Existing AppErrors are
 * returned unchanged; other errors are wrapped with the supplied code and
 * message while keeping the original error as `cause`.
 */
export function toAppError(
  error: unknown,
  fallbackCode: AppErrorCode = ERROR_CODES.STORAGE_ERROR,
  fallbackMessage = 'Unexpected error',
): AppError {
  if (isAppError(error)) return error;
  const detail = getErrorMessage(error);
  const message = detail.length > 0 ? `${fallbackMessage}: ${detail}` : fallbackMessage;
  return new AppError(fallbackCode, message, { causeType: describeErrorType(error) }, { cause: error });
}

function describeErrorType(error: unknown): string {
  if (error === null) return 'null';
  if (Array.isArray(error)) return 'array';
  return typeof error;
}

/** Produce a JSON-safe description of any thrown value. */
export function serializeError(error: unknown): SerializedAppError {
  if (isAppError(error)) return error.toJSON();
  return {
    name: error instanceof Error ? error.name : 'Error',
    code: UNKNOWN_ERROR_CODE,
    message: getErrorMessage(error),
    details: {},
  };
}
