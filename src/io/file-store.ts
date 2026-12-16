import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { STORE_FORMAT_VERSION } from '../core/constants.ts';
import { StorageError, ValidationError } from '../core/errors.ts';
import type { Note, NoteLimits } from '../core/models/note.ts';
import { DEFAULT_NOTE_LIMITS } from '../core/models/note.ts';
import { validateNote } from '../core/note.ts';
import type { NoteStore } from '../core/store.ts';
import { getErrorCode, getErrorMessage } from '../utils/errors.ts';
import { describeType, isPlainObject } from '../utils/validate.ts';

export { STORE_FORMAT_VERSION };

export interface StoreDocument {
  version: number;
  notes: Note[];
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

  constructor(filePath: string, limits: NoteLimits = DEFAULT_NOTE_LIMITS) {
    if (typeof filePath !== 'string' || filePath.trim() === '') {
      throw new ValidationError('filePath must be a non-empty string');
    }
    this.filePath = filePath;
    this.limits = limits;
  }

  describe(): string {
    return this.filePath;
  }

  async readAll(): Promise<Note[]> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if (getErrorCode(error) === 'ENOENT') return [];
      throw new StorageError(`Failed to read notes file at ${this.filePath}: ${getErrorMessage(error)}`, {
        filePath: this.filePath,
        code: getErrorCode(error),
      });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new StorageError(`Notes file is not valid JSON: ${this.filePath}`, {
        filePath: this.filePath,
        reason: getErrorMessage(error),
      });
    }
    return decodeStoreDocument(parsed, this.limits, this.filePath);
  }

  async writeAll(notes: readonly Note[]): Promise<void> {
    if (!Array.isArray(notes)) {
      throw new StorageError('notes must be an array', { received: describeType(notes) });
    }
    const document = encodeStoreDocument(notes, this.limits);
    const serialized = `${JSON.stringify(document, null, 2)}\n`;
    const tempPath = `${this.filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await mkdir(dirname(this.filePath), { recursive: true });
      await writeFile(tempPath, serialized, 'utf8');
      await rename(tempPath, this.filePath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw new StorageError(`Failed to write notes file at ${this.filePath}: ${getErrorMessage(error)}`, {
        filePath: this.filePath,
        code: getErrorCode(error),
      });
    }
  }
}
