import { mkdir, open, rename, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, basename } from 'node:path';
import { StorageError, ValidationError, getErrorMessage } from '../core/errors.ts';
import { createStorageError, toStorageError } from './errors.ts';
import { requireFilePath } from './paths.ts';
import type { Result } from './result.ts';
import { err, ok } from './result.ts';
import type { IoGuardOptions, IoRuntimeOptions } from './runtime.ts';
import { normalizeIoOptions, withRetry, withTimeout } from './runtime.ts';

/**
 * Atomic file persistence: data is written to a uniquely named temporary file
 * in the destination directory, synced to disk, then renamed over the target.
 * Readers therefore never observe a partially written file, and the previous
 * content stays intact when validation or writing fails.
 */

export interface AtomicWriteOptions extends IoGuardOptions {
  readonly encoding?: BufferEncoding;
  /** Call `fsync` on the temporary file before renaming (default `true`). */
  readonly sync?: boolean;
  /** Noun used in error messages, e.g. `notes file` or `file`. */
  readonly label?: string;
}

const ATOMIC_OPTION_KEYS = ['encoding', 'sync', 'label'] as const;

/** Build a collision-resistant temporary path next to the destination file. */
export function createTempPath(filePath: string): string {
  return `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
}

function validateAtomicOptions(options: AtomicWriteOptions): void {
  if (options.encoding !== undefined && typeof options.encoding !== 'string') {
    throw new ValidationError('atomic write options.encoding must be a string', { received: options.encoding });
  }
  if (options.sync !== undefined && typeof options.sync !== 'boolean') {
    throw new ValidationError('atomic write options.sync must be a boolean', { received: options.sync });
  }
  if (options.label !== undefined && (typeof options.label !== 'string' || options.label.trim() === '')) {
    throw new ValidationError('atomic write options.label must be a non-empty string', { received: options.label });
  }
}

function invalidOptionError(error: unknown, filePath: string, kind: 'invalid-path' | 'invalid-options'): StorageError {
  return new StorageError(getErrorMessage(error), {
    operation: 'write',
    filePath,
    kind,
    retryable: false,
  }, { cause: error });
}

/**
 * Persist `data` to `filePath` atomically with timeout and retry guards.
 * Throws {@link StorageError} for I/O failures (keeping structured details
 * such as `operation`, `filePath`, `code`, `kind`, `retryable` and `hint`).
 */
export async function atomicWriteFile(
  filePath: string,
  data: string | Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const rawPath = typeof filePath === 'string' ? filePath : String(filePath);
  let runtime: IoRuntimeOptions;
  let resolvedPath: string;
  try {
    runtime = normalizeIoOptions(options, 'atomic write options', ATOMIC_OPTION_KEYS);
    validateAtomicOptions(options);
  } catch (error) {
    throw invalidOptionError(error, rawPath, 'invalid-options');
  }
  try {
    resolvedPath = requireFilePath(filePath, 'filePath');
  } catch (error) {
    throw invalidOptionError(error, rawPath, 'invalid-path');
  }
  if (typeof data !== 'string' && !(data instanceof Uint8Array)) {
    throw invalidOptionError(
      new ValidationError('data must be a string or Uint8Array'),
      resolvedPath,
      'invalid-options',
    );
  }

  const label = options.label ?? 'file';
  const encoding = options.encoding ?? 'utf8';
  const shouldSync = options.sync ?? true;
  const directory = dirname(resolvedPath);
  const tempPath = createTempPath(resolvedPath);
  const operation = `write ${resolvedPath}`;

  try {
    await withRetry(
      async () => {
        await withTimeout(mkdir(directory, { recursive: true }), runtime.timeoutMs, `mkdir ${directory}`);
        const handle = await withTimeout(open(tempPath, 'w'), runtime.timeoutMs, `open ${tempPath}`);
        try {
          if (typeof data === 'string') {
            await withTimeout(handle.writeFile(data, { encoding }), runtime.timeoutMs, `write ${tempPath}`);
          } else {
            await withTimeout(handle.writeFile(data), runtime.timeoutMs, `write ${tempPath}`);
          }
          if (shouldSync) {
            await withTimeout(handle.sync(), runtime.timeoutMs, `sync ${tempPath}`);
          }
        } finally {
          await handle.close().catch(() => undefined);
        }
        await withTimeout(rename(tempPath, resolvedPath), runtime.timeoutMs, `rename ${tempPath}`);
      },
      runtime,
      operation,
    );
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw createStorageError(
      error,
      `Failed to write ${label} at ${resolvedPath}: ${getErrorMessage(error)}`,
      { operation: 'write', filePath: resolvedPath },
    );
  }
}

/** Result-returning variant of {@link atomicWriteFile} that never throws. */
export async function atomicWriteFileResult(
  filePath: string,
  data: string | Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<Result<void, StorageError>> {
  try {
    await atomicWriteFile(filePath, data, options);
    return ok(undefined);
  } catch (error) {
    const path = typeof filePath === 'string' ? filePath : String(filePath);
    return err(toStorageError(error, path, `Failed to write ${basename(path) || 'file'}`));
  }
}
