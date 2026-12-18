import { ValidationError } from '../core/errors.ts';
import { findUnknownKeys } from '../core/validators.ts';
import { describeType } from '../utils/validate.ts';
import { IoTimeoutError, isRetryableIoError } from './errors.ts';

/**
 * Timeout and retry guards shared by the IO adapters. Every filesystem
 * operation is bounded by a per-attempt timeout and retried a limited number
 * of times when the failure is classified as transient.
 */

export const DEFAULT_IO_TIMEOUT_MS = 5_000;
export const DEFAULT_IO_RETRIES = 2;
export const DEFAULT_IO_RETRY_DELAY_MS = 25;
export const MAX_IO_TIMEOUT_MS = 120_000;
export const MAX_IO_RETRIES = 5;
export const MAX_IO_RETRY_DELAY_MS = 5_000;

const IO_OPTION_KEYS = ['timeoutMs', 'retries', 'retryDelayMs'] as const;

export interface IoGuardOptions {
  readonly timeoutMs?: number;
  readonly retries?: number;
  readonly retryDelayMs?: number;
}

export interface IoRuntimeOptions {
  readonly timeoutMs: number;
  readonly retries: number;
  readonly retryDelayMs: number;
}

function requireBoundedInteger(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new ValidationError(`${label} must be an integer`, { received: describeType(value) });
  }
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new ValidationError(`${label} must be between ${min} and ${max}`, { received: value });
  }
  return value;
}

/**
 * Validate and freeze timeout/retry options. Unknown keys are rejected so
 * option typos fail loudly instead of being silently ignored.
 */
export function normalizeIoOptions(
  options: IoGuardOptions | undefined,
  label = 'ioOptions',
  extraKeys: readonly string[] = [],
): IoRuntimeOptions {
  if (options !== undefined) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new ValidationError(`${label} must be an object`, { received: describeType(options) });
    }
    const unknown = findUnknownKeys(options as unknown as Record<string, unknown>, [
      ...IO_OPTION_KEYS,
      ...extraKeys,
    ]);
    if (unknown.length > 0) {
      throw new ValidationError(`${label} contains unknown option(s): ${unknown.join(', ')}`, { unknown });
    }
  }
  const source = options ?? {};
  return Object.freeze({
    timeoutMs:
      source.timeoutMs === undefined
        ? DEFAULT_IO_TIMEOUT_MS
        : requireBoundedInteger(source.timeoutMs, `${label}.timeoutMs`, 1, MAX_IO_TIMEOUT_MS),
    retries:
      source.retries === undefined
        ? DEFAULT_IO_RETRIES
        : requireBoundedInteger(source.retries, `${label}.retries`, 0, MAX_IO_RETRIES),
    retryDelayMs:
      source.retryDelayMs === undefined
        ? DEFAULT_IO_RETRY_DELAY_MS
        : requireBoundedInteger(source.retryDelayMs, `${label}.retryDelayMs`, 0, MAX_IO_RETRY_DELAY_MS),
  });
}

/**
 * Reject a promise that does not settle within `timeoutMs` with an
 * {@link IoTimeoutError}. Late rejections of the original promise are
 * observed so they cannot surface as unhandled rejections.
 */
export async function withTimeout<T>(work: Promise<T>, timeoutMs: number, operation: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return work;
  const observed = Promise.resolve(work);
  observed.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new IoTimeoutError(operation, timeoutMs)), timeoutMs);
  });
  try {
    return await Promise.race([observed, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Run `attempt` up to `options.retries + 1` times. Retries only happen when
 * `isRetryable` reports the failure as transient, and use a short exponential
 * backoff derived from `retryDelayMs`.
 */
export async function withRetry<T>(
  attempt: (attemptIndex: number) => Promise<T>,
  options: IoRuntimeOptions,
  operation: string,
  isRetryable: (error: unknown) => boolean = isRetryableIoError,
): Promise<T> {
  let lastError: unknown;
  for (let index = 0; index <= options.retries; index += 1) {
    try {
      return await attempt(index);
    } catch (error) {
      lastError = error;
      if (index >= options.retries || !isRetryable(error)) throw error;
      const delayMs = Math.min(options.retryDelayMs * 2 ** index, MAX_IO_RETRY_DELAY_MS);
      if (delayMs > 0) await sleep(delayMs);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`I/O operation "${operation}" failed`);
}
