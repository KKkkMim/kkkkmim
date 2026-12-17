import { ValidationError } from './errors.ts';
import type { Note } from './models/note.ts';
import { requireArray, requireIdentifier, requireObject } from './validators.ts';

/**
 * Pure, immutable helpers for note collections. They never mutate their input
 * so storage orchestration can safely reuse the previous snapshot.
 */

/** Validate that a single value looks like a persisted note before touching it. */
export function requireNoteRecord(value: unknown, label = 'note'): Note {
  const source = requireObject(value, label);
  requireIdentifier(source.id, `${label}.id`);
  return source as unknown as Note;
}

/** Validate a note list at a boundary and return it unchanged. */
export function requireNoteList(value: unknown, label = 'notes'): readonly Note[] {
  const list = requireArray<unknown>(value, label);
  for (let index = 0; index < list.length; index += 1) {
    requireNoteRecord(list[index], `${label}[${index}]`);
  }
  return list as readonly Note[];
}

export function collectNoteIds(notes: readonly Note[]): Set<string> {
  return new Set(notes.map((note) => note.id));
}

export function appendNote(notes: readonly Note[], note: Note): Note[] {
  return [...notes, note];
}

export function removeNoteById(notes: readonly Note[], id: string): Note[] {
  return notes.filter((note) => note.id !== id);
}
