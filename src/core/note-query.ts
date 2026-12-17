import { NotFoundError, ValidationError } from './errors.ts';
import type { Note, NoteSummary } from './models/note.ts';
import { requireNoteList } from './note-collection.ts';
import { createNoteSummary, matchesQuery } from './note.ts';
import { MAX_LOOKUP_ID_LENGTH } from '../utils/ids.ts';
import { requireString } from '../utils/validate.ts';

/**
 * Resolve a full id or a unique id prefix against a list of notes.
 */
export function resolveNote(notes: readonly Note[], idOrPrefix: unknown): Note {
  const list = requireNoteList(notes);
  const query = requireString(idOrPrefix, 'note id', { min: 1, max: MAX_LOOKUP_ID_LENGTH });
  const exact = list.find((note) => note.id === query);
  if (exact !== undefined) return exact;
  const matches = list
    .filter((note) => note.id.startsWith(query))
    .sort((left, right) => left.id.localeCompare(right.id));
  if (matches.length === 1) return matches[0];
  if (matches.length === 0) {
    throw new NotFoundError(`No note matches "${query}"`, { id: query });
  }
  const ids = matches.map((note) => note.id);
  throw new ValidationError(`Note id prefix "${query}" is ambiguous: ${ids.join(', ')}`, {
    id: query,
    matches: ids,
  });
}

/**
 * Order notes from most to least recently updated, breaking ties by creation
 * time and then id so results are deterministic.
 */
export function sortByRecency(notes: readonly Note[]): Note[] {
  const list = requireNoteList(notes);
  return [...list].sort((left, right) => {
    const updated = Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    if (updated !== 0) return updated;
    const created = Date.parse(right.createdAt) - Date.parse(left.createdAt);
    if (created !== 0) return created;
    return left.id.localeCompare(right.id);
  });
}

export function filterNotesByTag(notes: readonly Note[], tag: string): Note[] {
  const list = requireNoteList(notes);
  const normalized = requireString(tag, 'tag filter', { min: 1, trim: false });
  return list.filter((note) => note.tags.includes(normalized));
}

export function searchNotes(notes: readonly Note[], query: string): Note[] {
  const list = requireNoteList(notes);
  const normalized = requireString(query, 'search query', { min: 1 });
  return list.filter((note) => matchesQuery(note, normalized));
}

export function summarizeNotes(notes: readonly Note[]): NoteSummary[] {
  const list = requireNoteList(notes);
  return list.map((note) => createNoteSummary(note));
}
