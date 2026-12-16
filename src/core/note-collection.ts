import type { Note } from './models/note.ts';

/**
 * Pure, immutable helpers for note collections. They never mutate their input
 * so storage orchestration can safely reuse the previous snapshot.
 */

export function collectNoteIds(notes: readonly Note[]): Set<string> {
  return new Set(notes.map((note) => note.id));
}

export function appendNote(notes: readonly Note[], note: Note): Note[] {
  return [...notes, note];
}

export function removeNoteById(notes: readonly Note[], id: string): Note[] {
  return notes.filter((note) => note.id !== id);
}
