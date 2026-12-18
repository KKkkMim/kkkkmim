import { STORE_FORMAT_VERSION } from '../core/constants.ts';
import { StorageError, ValidationError, getErrorMessage } from '../core/errors.ts';
import type { Note, NoteLimits } from '../core/models/note.ts';
import { DEFAULT_NOTE_LIMITS } from '../core/models/note.ts';
import { validateNote } from '../core/note.ts';
import type { NoteStore } from '../core/store.ts';
import { describeType, isPlainObject } from '../utils/validate.ts';
import { atomicWriteFile } from './atomic.ts';
import { createStorageError, errnoError, toStorageError } from './errors.ts';
import { resolveFilePath } from './paths.ts';
import type { ReadFileOutcome } from './read.ts';
import { readUtf8FileBounded } from './read.ts';
import type { Result } from './result.ts';
import { err, ok } from './result.ts';
import type { IoGuardOptions, IoRuntimeOptions } from './runtime.ts';
import { normalizeIoOptions } from './runtime.ts';

export { STORE_FORMAT_VERSION };

/** Default upper bound for the persisted notes file (32 MiB). */
export const DEFAULT_MAX_STORE_BYTES = 32 * 1024 * 1024;
/** Hard ceiling accepted for `maxBytes` in {@link FileStoreOptions}. */
export const MAX_STORE_BYTES_LIMIT = 256 * 1024 * 1024;

export interface StoreDocument {
  version: number;
  notes: Note[];
}

export interface FileStoreOptions extends IoGuardOptions {
  /** Maximum accepted notes file size in bytes. */
  readonly maxBytes?: number;
  /** When provided, the resolved file path must stay inside this directory. */
  readonly rootDir?: string;
}

export interface FileStoreRuntimeOptions extends IoRuntimeOptions {
  readonly maxBytes: number;
  readonly rootDir: string | undefined;
}

const STORE_OPTION_KEYS = ['maxBytes', 'rootDir'] as const;

function normalizeStoreOptions(options: FileStoreOptions): FileStoreRuntimeOptions {
  const runtime = normalizeIoOptions(options, 'store options', STORE_OPTION_KEYS);
  const source = options as FileStoreOptions;
  const maxBytes = source.maxBytes === undefined ? DEFAULT_MAX_STORE_BYTES : source.maxBytes;
  if (
    typeof maxBytes !== 'number' ||
    !Number.isInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > MAX_STORE_BYTES_LIMIT
  ) {
    throw new ValidationError(
      `store options.maxBytes must be an integer between 1 and ${MAX_STORE_BYTES_LIMIT}`,
      { received: maxBytes },
    );
  }
  const { rootDir } = source;
  if (rootDir !== undefined) {
    if (typeof rootDir !== 'string' || rootDir.trim() === '') {
      throw new ValidationError('store options.rootDir must be a non-empty string', {
        received: describeType(rootDir),
      });
    }
    if (rootDir.includes('\0')) {
      throw new ValidationError('store options.rootDir must not contain null bytes', { received: rootDir });
    }
  }
  return Object.freeze({ ...runtime, maxBytes, rootDir });
}

/**
 * Validate raw parsed JSON from a notes file into immutable notes.
 */
export function decodeStoreDocument(value: unknown, limits: NoteLimits, sourceLabel: string): Note[] {
  if (!isPlainObject(value)) {
    throw new StorageError(`${sourceLabel} must contain a JSON object`, {
      source: sourceLabel,
      received: describeType(value),
    });
  }
  if (value.version !== STORE_FORMAT_VERSION) {
    throw new StorageError(`${sourceLabel} has unsupported version ${String(value.version)}`, {
      source: sourceLabel,
      version: value.version,
    });
  }
  if (!Array.isArray(value.notes)) {
    throw new StorageError(`${sourceLabel} must contain a "notes" array`, { source: sourceLabel });
  }
  const notes: Note[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.notes.length; index += 1) {
    let note: Note;
    try {
      note = validateNote(value.notes[index], limits);
    } catch (error) {
      throw new StorageError(
        `${sourceLabel} contains an invalid note at index ${index}: ${getErrorMessage(error)}`,
        { source: sourceLabel, index },
      );
    }
    if (seen.has(note.id)) {
      throw new StorageError(`${sourceLabel} contains duplicate note id "${note.id}"`, {
        source: sourceLabel,
        id: note.id,
      });
    }
    seen.add(note.id);
    notes.push(note);
  }
  return notes;
}

/**
 * Validate notes and wrap them in the versioned persistence document.
 */
export function encodeStoreDocument(notes: readonly Note[], limits: NoteLimits = DEFAULT_NOTE_LIMITS): StoreDocument {
  const validated = notes.map((note, index) => {
    try {
      return validateNote(note, limits);
    } catch (error) {
      throw new StorageError(`Refusing to persist invalid note at index ${index}: ${getErrorMessage(error)}`, {
        index,
      });
    }
  });
  return { version: STORE_FORMAT_VERSION, notes: validated };
}

export class FileNoteStore implements NoteStore {
  readonly filePath: string;
  readonly limits: NoteLimits;
  readonly options: FileStoreRuntimeOptions;

  constructor(
    filePath: string,
    limits: NoteLimits = DEFAULT_NOTE_LIMITS,
    options: FileStoreOptions = {},
  ) {
    const resolvedOptions = normalizeStoreOptions(options);
    this.filePath = resolveFilePath(filePath, resolvedOptions.rootDir, 'filePath');
    this.limits = limits;
    this.options = resolvedOptions;
  }

  describe(): string {
    return this.filePath;
  }

  async readAll(): Promise<Note[]> {
    const result = await this.readAllResult();
    if (result.ok) return result.value;
    throw result.error;
  }

  /**
   * Structured variant of {@link readAll}. A missing file is reported as a
   * successful empty list; I/O and corruption failures are returned as
   * `{ ok: false, error }`.
   */
  async readAllResult(): Promise<Result<Note[], StorageError>> {
    let outcome: ReadFileOutcome;
    try {
      outcome = await readUtf8FileBounded(this.filePath, {
        runtime: this.options,
        maxBytes: this.options.maxBytes,
        operation: 'read notes file',
      });
    } catch (error) {
      return err(
        createStorageError(
          error,
          `Failed to read notes file at ${this.filePath}: ${getErrorMessage(error)}`,
          { operation: 'read', filePath: this.filePath },
        ),
      );
    }

    if (outcome.status === 'missing') return ok([]);
    if (outcome.status === 'directory') {
      const directory = errnoError('EISDIR', `illegal operation on a directory, read '${this.filePath}'`);
      return err(
        createStorageError(
          directory,
          `Failed to read notes file at ${this.filePath}: ${getErrorMessage(directory)}`,
          { operation: 'read', filePath: this.filePath },
        ),
      );
    }
    if (outcome.status === 'too-large') {
      const tooLarge = errnoError(
        'EFBIG',
        `file size ${outcome.size} exceeds limit of ${outcome.maxBytes} bytes`,
      );
      return err(
        createStorageError(
          tooLarge,
          `Notes file is too large at ${this.filePath} (${outcome.size} bytes exceeds limit of ${outcome.maxBytes} bytes)`,
          { operation: 'read', filePath: this.filePath, kind: 'too-large', code: 'EFBIG' },
          { size: outcome.size, maxBytes: outcome.maxBytes },
        ),
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(outcome.text);
    } catch (error) {
      return err(
        createStorageError(
          error,
          `Notes file is not valid JSON: ${this.filePath}`,
          {
            operation: 'parse',
            filePath: this.filePath,
            kind: 'invalid-data',
            hint: 'inspect the file for truncated or malformed JSON',
          },
          { reason: getErrorMessage(error) },
        ),
      );
    }
    try {
      return ok(decodeStoreDocument(parsed, this.limits, this.filePath));
    } catch (error) {
      if (error instanceof StorageError) return err(error);
      return err(
        toStorageError(error, this.filePath, `Failed to decode notes file at ${this.filePath}`, 'decode'),
      );
    }
  }

  async writeAll(notes: readonly Note[]): Promise<void> {
    const result = await this.writeAllResult(notes);
    if (result.ok) return;
    throw result.error;
  }

  /**
   * Structured variant of {@link writeAll}. Notes are validated and encoded
   * before any filesystem access, then persisted atomically with timeout and
   * retry guards. Existing content is preserved on every failure path.
   */
  async writeAllResult(notes: readonly Note[]): Promise<Result<void, StorageError>> {
    if (!Array.isArray(notes)) {
      return err(
        new StorageError('notes must be an array', {
          operation: 'encode',
          filePath: this.filePath,
          received: describeType(notes),
        }),
      );
    }
    let document: StoreDocument;
    try {
      document = encodeStoreDocument(notes, this.limits);
    } catch (error) {
      if (error instanceof StorageError) return err(error);
      return err(toStorageError(error, this.filePath, 'Failed to encode notes', 'encode'));
    }
    const serialized = `${JSON.stringify(document, null, 2)}\n`;
    try {
      await atomicWriteFile(this.filePath, serialized, {
        timeoutMs: this.options.timeoutMs,
        retries: this.options.retries,
        retryDelayMs: this.options.retryDelayMs,
        label: 'notes file',
      });
      return ok(undefined);
    } catch (error) {
      if (error instanceof StorageError) return err(error);
      return err(
        toStorageError(
          error,
          this.filePath,
          `Failed to write notes file at ${this.filePath}`,
          'write',
        ),
      );
    }
  }
}
