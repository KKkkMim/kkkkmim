import assert from 'node:assert/strict';
import { AppError, ERROR_CODES, type AppErrorCode } from '../../src/core/errors.ts';

/** Predicate for `assert.throws` / `assert.rejects`: matches code and message. */
export function isCodedError(error: unknown, code: AppErrorCode, pattern?: RegExp): boolean {
  if (!(error instanceof AppError)) return false;
  if (error.code !== code) return false;
  return pattern === undefined || pattern.test(error.message);
}

export function expectValidation(pattern?: RegExp): (error: unknown) => boolean {
  return (error: unknown) => isCodedError(error, ERROR_CODES.VALIDATION_ERROR, pattern);
}

export function expectNotFound(pattern?: RegExp): (error: unknown) => boolean {
  return (error: unknown) => isCodedError(error, ERROR_CODES.NOT_FOUND, pattern);
}

export function expectStorage(pattern?: RegExp): (error: unknown) => boolean {
  return (error: unknown) => isCodedError(error, ERROR_CODES.STORAGE_ERROR, pattern);
}

export function expectConfig(pattern?: RegExp): (error: unknown) => boolean {
  return (error: unknown) => isCodedError(error, ERROR_CODES.CONFIG_ERROR, pattern);
}

export function expectUsage(pattern?: RegExp): (error: unknown) => boolean {
  return (error: unknown) => isCodedError(error, ERROR_CODES.USAGE_ERROR, pattern);
}

/** Assert a synchronous call fails with an {@link AppError} of `code`. */
export function assertCodedError(
  fn: () => unknown,
  code: AppErrorCode,
  pattern?: RegExp,
): AppError {
  let captured: unknown;
  assert.throws(fn, (error: unknown) => {
    captured = error;
    return isCodedError(error, code, pattern);
  });
  return captured as AppError;
}

/** Assert an async call rejects with an {@link AppError} of `code`. */
export async function assertRejectsCoded(
  promise: Promise<unknown>,
  code: AppErrorCode,
  pattern?: RegExp,
): Promise<AppError> {
  let captured: unknown;
  await assert.rejects(promise, (error: unknown) => {
    captured = error;
    return isCodedError(error, code, pattern);
  });
  return captured as AppError;
}

/** Return a clock function always producing the supplied date. */
export function fixedClock(date: Date): () => Date {
  return () => new Date(date);
}

/** Return a generator that yields the supplied ids in order, repeating the last. */
export function sequenceIdGenerator(ids: readonly string[]): () => string {
  let index = 0;
  return () => {
    const id = ids[Math.min(index, ids.length - 1)];
    index += 1;
    return id;
  };
}
