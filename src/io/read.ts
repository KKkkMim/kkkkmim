import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { getErrorCode } from '../core/errors.ts';
import type { IoRuntimeOptions } from './runtime.ts';
import { withRetry, withTimeout } from './runtime.ts';

/**
 * Bounded UTF-8 file reader used by both configuration loading and the note
 * store. Expected non-exceptional outcomes (missing file, directory, file
 * larger than the limit) are returned as a discriminated union; unexpected
 * OS errors are thrown raw so callers can map them to their own error type.
 */

export interface BoundedReadOptions {
  readonly runtime: IoRuntimeOptions;
  readonly maxBytes: number;
  readonly operation?: string;
}

export type ReadFileOutcome =
  | { readonly status: 'ok'; readonly text: string; readonly size: number }
  | { readonly status: 'missing' }
  | { readonly status: 'too-large'; readonly size: number; readonly maxBytes: number }
  | { readonly status: 'directory' };

export async function readUtf8FileBounded(
  filePath: string,
  options: BoundedReadOptions,
): Promise<ReadFileOutcome> {
  const { runtime, maxBytes } = options;
  const operation = options.operation ?? `read ${filePath}`;

  return withRetry<ReadFileOutcome>(
    async () => {
      let handle: FileHandle;
      try {
        handle = await withTimeout(open(filePath, 'r'), runtime.timeoutMs, `open ${filePath}`);
      } catch (error) {
        const code = getErrorCode(error);
        if (code === 'ENOENT') return { status: 'missing' };
        if (code === 'EISDIR') return { status: 'directory' };
        throw error;
      }
      try {
        const stats = await withTimeout(handle.stat(), runtime.timeoutMs, `stat ${filePath}`);
        if (stats.isDirectory()) return { status: 'directory' };
        if (stats.size > maxBytes) {
          return { status: 'too-large', size: stats.size, maxBytes };
        }
        const text = await withTimeout(
          handle.readFile({ encoding: 'utf8' }),
          runtime.timeoutMs,
          `read ${filePath}`,
        );
        return { status: 'ok', text, size: stats.size };
      } catch (error) {
        if (getErrorCode(error) === 'EISDIR') return { status: 'directory' };
        throw error;
      } finally {
        await handle.close().catch(() => undefined);
      }
    },
    runtime,
    operation,
  );
}
