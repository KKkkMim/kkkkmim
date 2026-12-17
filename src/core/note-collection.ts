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
  const list = requireNoteList(notes);
  return new Set(list.map((note) => note.id));
}

export function appendNote(notes: readonly Note[], note: Note): Note[] {
  const list = requireNoteList(notes);
  const candidate = requireNoteRecord(note, 'note');
  if (list.some((existing) => existing.id === candidate.id)) {
    throw new ValidationError(`A note with id "${candidate.id}" already exists`, { id: candidate.id });
  }
  return [...list, candidate];
}

export function removeNoteById(notes: readonly Note[], id: string): Note[] {
  const list = requireNoteList(notes);
  const targetId = requireIdentifier(id, 'note id');
  return list.filter((note) => note.id !== targetId);
}
