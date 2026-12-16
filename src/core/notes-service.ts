import { StorageError, ValidationError } from './errors.ts';
import type { AppConfig, NotesSettings } from './models/config.ts';
import { toNotesSettings } from './models/config.ts';
import type { CreateNoteInput, Note, NoteLimits, NoteSummary } from './models/note.ts';
import { buildNote, normalizeNoteInput, normalizeTag } from './note.ts';
import { appendNote, collectNoteIds, removeNoteById } from './note-collection.ts';
import { filterNotesByTag, resolveNote, searchNotes, sortByRecency, summarizeNotes } from './note-query.ts';
import type { NoteStore } from './store.ts';
import { MAX_ID_ATTEMPTS, MAX_SEARCH_QUERY_LENGTH } from './constants.ts';
import { createId } from '../utils/ids.ts';
import { requireInteger, requireString } from '../utils/validate.ts';

export { resolveNote } from './note-query.ts';

export interface NotesServiceOptions {
  store: NoteStore;
  config: AppConfig;
  now?: () => Date;
  generateId?: (options: { prefix: string; length: number }) => string;
}

export interface ListOptions {
  limit?: number;
  tag?: string;
}

export interface SearchOptions {
  limit?: number;
}

/**
 * Orchestrates note use cases over a {@link NoteStore}.
 *
 * The service itself only coordinates: validation and note construction live
 * in `note.ts`, collection updates in `note-collection.ts`, query helpers in
 * `note-query.ts` and settings projection in `models/config.ts`.
 */
export class NotesService {
  readonly config: AppConfig;
  private readonly store: NoteStore;
  private readonly now: () => Date;
  private readonly generateId: (options: { prefix: string; length: number }) => string;

  constructor(options: NotesServiceOptions) {
    if (options === null || typeof options !== 'object') {
      throw new ValidationError('NotesService options must be an object');
    }
    const { store, config } = options;
    if (
      store === null ||
      typeof store !== 'object' ||
      typeof store.readAll !== 'function' ||
      typeof store.writeAll !== 'function'
    ) {
      throw new ValidationError('NotesService requires a store with readAll() and writeAll()');
    }
    if (config === null || typeof config !== 'object' || config.notes === undefined) {
      throw new ValidationError('NotesService requires a resolved configuration');
    }
    this.store = store;
    this.config = config;
    this.now = options.now ?? (() => new Date());
    this.generateId = options.generateId ?? ((idOptions) => createId(idOptions));
  }

  get settings(): NotesSettings {
    return toNotesSettings(this.config);
  }

  get limits(): NoteLimits {
    return this.settings.limits;
  }

  get storeLocation(): string {
    return typeof this.store.describe === 'function' ? this.store.describe() : 'unknown';
  }

  async add(input: CreateNoteInput): Promise<Note> {
    const notes = await this.store.readAll();
    const note = this.buildNewNote(input, notes);
    await this.store.writeAll(appendNote(notes, note));
    return note;
  }

  async list(options: ListOptions = {}): Promise<NoteSummary[]> {
    if (options === null || typeof options !== 'object') {
      throw new ValidationError('list options must be an object');
    }
    const limit = this.resolveLimit(options.limit);
    const tagFilter = options.tag === undefined ? undefined : normalizeTag(options.tag, this.limits, 'tag filter');
    const notes = await this.store.readAll();
    const filtered =
      tagFilter === undefined ? notes : notes.filter((note) => note.tags.includes(tagFilter));
    return sortByRecency(filtered)
      .slice(0, limit)
      .map((note) => createNoteSummary(note));
  }

  async get(idOrPrefix: string): Promise<Note> {
    const notes = await this.store.readAll();
    return resolveNote(notes, idOrPrefix);
  }

  async search(query: string, options: SearchOptions = {}): Promise<NoteSummary[]> {
    if (options === null || typeof options !== 'object') {
      throw new ValidationError('search options must be an object');
    }
    const normalizedQuery = requireString(query, 'search query', { min: 1, max: 200 });
    const limit = this.resolveLimit(options.limit);
    const notes = await this.store.readAll();
    return sortByRecency(notes.filter((note) => matchesQuery(note, normalizedQuery)))
      .slice(0, limit)
      .map((note) => createNoteSummary(note));
  }

  async remove(idOrPrefix: string): Promise<Note> {
    const notes = await this.store.readAll();
    const target = resolveNote(notes, idOrPrefix);
    const remaining = notes.filter((note) => note.id !== target.id);
    await this.store.writeAll(remaining);
    return target;
  }

  private resolveLimit(limit: number | undefined): number {
    if (limit === undefined) return this.config.notes.defaultListLimit;
    return requireInteger(limit, 'limit', { min: 1, max: this.config.notes.maxListLimit });
  }

  private buildNewNote(input: CreateNoteInput, existing: readonly Note[]): Note {
    const fields = normalizeNoteInput(input, this.limits);
    const existingIds = new Set(existing.map((note) => note.id));
    const { idPrefix, idLength } = this.config.notes;
    const now = this.now();
    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
      const candidateId = this.generateId({ prefix: idPrefix, length: idLength });
      if (typeof candidateId !== 'string' || candidateId.length === 0) {
        throw new StorageError('ID generator returned an invalid id', { attempt });
      }
      if (existingIds.has(candidateId)) continue;
      return buildNote(fields, candidateId, now);
    }
    throw new StorageError(`Unable to generate a unique note id after ${MAX_ID_ATTEMPTS} attempts`, {
      attempts: MAX_ID_ATTEMPTS,
    });
  }
}
