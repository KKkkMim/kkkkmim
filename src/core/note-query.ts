import { NotFoundError, ValidationError } from './errors.ts';
import type { Note, NoteSummary } from './models/note.ts';
import { createNoteSummary, matchesQuery } from './note.ts';
import { MAX_LOOKUP_ID_LENGTH } from '../utils/ids.ts';
import { requireString } from '../utils/validate.ts';

/**
 * Resolve a full id or a unique id prefix against a list of notes.
 */
export function resolveNote(notes: readonly Note[], idOrPrefix: unknown): Note {
  const query = requireString(idOrPrefix, 'note id', { min: 1, max: MAX_LOOKUP_ID_LENGTH });
  const exact = notes.find((note) => note.id === query);
  if (exact !== undefined) return exact;
  const matches = notes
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
  return [...notes].sort((left, right) => {
    const updated = Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    if (updated !== 0) return updated;
    const created = Date.parse(right.createdAt) - Date.parse(left.createdAt);
    if (created !== 0) return created;
    return left.id.localeCompare(right.id);
  });
}

export function filterNotesByTag(notes: readonly Note[], tag: string): Note[] {
  return notes.filter((note) => note.tags.includes(tag));
}

export function searchNotes(notes: readonly Note[], query: string): Note[] {
  return notes.filter((note) => matchesQuery(note, query));
}

export function summarizeNotes(notes: readonly Note[]): NoteSummary[] {
  return notes.map((note) => createNoteSummary(note));
}
