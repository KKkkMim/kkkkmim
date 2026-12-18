import { ConfigError, StorageError, getErrorCode, getErrorMessage } from '../core/errors.ts';
import type { ErrorDetails } from '../core/errors.ts';

/**
 * Error mapping for the IO boundary.
 *
 * Node.js file system failures arrive as plain `Error` objects with an errno
 * `code` property. This module classifies them into stable kinds, decides
 * whether an operation is worth retrying, and wraps them into the typed
 * `StorageError` / `ConfigError` hierarchy with structured `details`.
 */

export type IoErrorKind =
  | 'not-found'
  | 'permission'
  | 'busy'
  | 'no-space'
  | 'is-directory'
  | 'not-directory'
  | 'invalid-path'
  | 'invalid-options'
  | 'invalid-data'
  | 'too-large'
  | 'timeout'
  | 'aborted'
  | 'unknown';

export interface IoClassification {
  readonly kind: IoErrorKind;
  readonly retryable: boolean;
}

const CODE_KINDS: Readonly<Record<string, IoErrorKind>> = Object.freeze({
  ENOENT: 'not-found',
  EACCES: 'permission',
  EPERM: 'permission',
  EROFS: 'permission',
  EBUSY: 'busy',
  EAGAIN: 'busy',
  ETXTBSY: 'busy',
  EMFILE: 'busy',
  ENFILE: 'busy',
  ENOSPC: 'no-space',
  EDQUOT: 'no-space',
  EISDIR: 'is-directory',
  ENOTDIR: 'not-directory',
  EINVAL: 'invalid-path',
  ENAMETOOLONG: 'invalid-path',
  ELOOP: 'invalid-path',
  EXDEV: 'invalid-path',
  ETIMEDOUT: 'timeout',
  ABORT_ERR: 'aborted',
  ECANCELED: 'aborted',
});

const KIND_HINTS: Readonly<Partial<Record<IoErrorKind, string>>> = Object.freeze({
  'not-found': 'verify the path exists before accessing it',
  permission: 'check file system permissions for the path',
  busy: 'another process may be holding the file; retry once it is released',
  'no-space': 'free disk space and retry',
  'is-directory': 'expected a file path but found a directory',
  'not-directory': 'a parent path component is not a directory',
  'invalid-path': 'check the path for invalid characters or unsupported segments',
  'invalid-options': 'check the IO option values',
  'invalid-data': 'check the file contents for malformed JSON or records',
  'too-large': 'reduce the file size or raise maxBytes within the allowed limit',
  timeout: 'the operation did not finish in time; check for slow or locked storage',
});

/**
 * Errno codes that are commonly transient. `EPERM`/`EACCES` are included
 * because Windows reports locked or still-being-scanned files that way during
 * rename; retries are bounded and use a short backoff.
 */
export const RETRYABLE_IO_CODES: readonly string[] = Object.freeze([
  'EBUSY',
  'EAGAIN',
  'ETXTBSY',
  'EMFILE',
  'ENFILE',
  'EPERM',
  'EACCES',
]);

/** Error raised when a guarded IO operation exceeds its time budget. */
export class IoTimeoutError extends Error {
  readonly code = 'ETIMEDOUT';
  readonly operation: string;
  readonly timeoutMs: number;

  constructor(operation: string, timeoutMs: number) {
    super(`I/O operation "${operation}" timed out after ${timeoutMs}ms`);
    this.name = 'IoTimeoutError';
    this.operation = operation;
    this.timeoutMs = timeoutMs;
  }
}

/** Classify any thrown value into a stable IO error kind and retry hint. */
export function classifyIoError(error: unknown): IoClassification {
  if (error instanceof IoTimeoutError) return { kind: 'timeout', retryable: false };
  const code = getErrorCode(error);
  if (code !== undefined) {
    const kind = CODE_KINDS[code];
    if (kind !== undefined) {
      return { kind, retryable: RETRYABLE_IO_CODES.includes(code) };
    }
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return { kind: 'aborted', retryable: false };
  }
  return { kind: 'unknown', retryable: false };
}

/** Whether retrying the operation that produced `error` may succeed. */
export function isRetryableIoError(error: unknown): boolean {
  return classifyIoError(error).retryable;
}

/** Human-readable hint for an IO failure, when one is known. */
export function ioErrorHint(error: unknown): string | undefined {
  return KIND_HINTS[classifyIoError(error).kind];
}

/** Build a synthetic errno-style error so callers can share mapping paths. */
export function errnoError(code: string, message: string): Error & { code: string } {
  const error = new Error(message.includes(code) ? message : `${code}: ${message}`) as Error & { code: string };
  error.code = code;
  return error;
}

export type IoOperation =
  | 'open'
  | 'read'
  | 'parse'
  | 'write'
  | 'mkdir'
  | 'rename'
  | 'remove'
  | 'sync'
  | 'stat'
  | 'load'
  | 'encode'
  | 'decode'
  | 'options';

export interface IoFailureContext {
  readonly operation: IoOperation | string;
  readonly filePath: string;
  /** Override the classified kind (for example `invalid-data` on JSON errors). */
  readonly kind?: IoErrorKind;
  /** Override the reported machine code (for example `ENOENT`). */
  readonly code?: string;
  readonly hint?: string;
}

function buildDetails(
  error: unknown,
  context: IoFailureContext,
  extraDetails: ErrorDetails,
): ErrorDetails {
  const classification = classifyIoError(error);
  const kind = context.kind ?? classification.kind;
  const code = context.code ?? getErrorCode(error);
  const retryable = context.kind === undefined ? classification.retryable : false;
  const hint = context.hint ?? KIND_HINTS[kind];
  const details: Record<string, unknown> = {
    operation: context.operation,
    filePath: context.filePath,
    kind,
    retryable,
  };
  if (code !== undefined) details.code = code;
  if (hint !== undefined) details.hint = hint;
  for (const [key, value] of Object.entries(extraDetails)) {
    if (value !== undefined) details[key] = value;
  }
  return details;
}

function buildOptions(error: unknown): { cause?: unknown } {
  return error === undefined ? {} : { cause: error };
}

/** Map a raw failure into a {@link StorageError} with structured details. */
export function createStorageError(
  error: unknown,
  message: string,
  context: IoFailureContext,
  extraDetails: ErrorDetails = {},
): StorageError {
  return new StorageError(message, buildDetails(error, context, extraDetails), buildOptions(error));
}

/** Map a raw failure into a {@link ConfigError} with structured details. */
export function createConfigError(
  error: unknown,
  message: string,
  context: IoFailureContext,
  extraDetails: ErrorDetails = {},
): ConfigError {
  return new ConfigError(message, buildDetails(error, context, extraDetails), buildOptions(error));
}

/**
 * Ensure an arbitrary thrown value is a {@link StorageError}, preserving
 * existing storage errors and their details.
 */
export function toStorageError(
  error: unknown,
  filePath: string,
  fallbackMessage: string,
  operation: IoOperation | string = 'write',
): StorageError {
  if (error instanceof StorageError) return error;
  return createStorageError(error, `${fallbackMessage}: ${getErrorMessage(error)}`, {
    operation,
    filePath,
  });
}
