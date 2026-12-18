import { StorageError, ValidationError } from './errors.ts';
import { CONFIG_BOUNDS, MAX_ID_ATTEMPTS, MAX_SEARCH_QUERY_LENGTH } from './constants.ts';
import type { AppConfig, NotesSettings } from './models/config.ts';
import { toNotesSettings } from './models/config.ts';
import type {
  BatchRemoveResult,
  BatchTagOptions,
  BatchTagResult,
  BatchTargetOptions,
  NoteFilterCriteria,
  SortOrder,
  TagFilterMode,
  TagStat,
  TagStatsOptions,
} from './models/features.ts';
import type { CreateNoteInput, Note, NoteLimits, NoteSummary } from './models/note.ts';
import { buildNote, normalizeNoteInput, normalizeTag, validateNoteLimits } from './note.ts';
import { appendNote, collectNoteIds, removeNoteById } from './note-collection.ts';
import { filterNotesByTag, resolveNote, sortByRecency, summarizeNotes } from './note-query.ts';
import {
  addTagsToNotes,
  collectTagStats,
  filterNotes,
  normalizeFilterCriteria,
  removeNotesByIds,
  removeTagsFromNotes,
  requireBatchTags,
  requireBatchTargets,
} from './features/index.ts';
import type { NoteStore } from './store.ts';
import {
  isPlainObject,
  requireFunction,
  requireIntegerInRange,
  requireLimit,
  requireObject,
  requireString,
} from './validators.ts';
import { MAX_LOOKUP_ID_LENGTH, createId, isValidId } from '../utils/ids.ts';

export { resolveNote } from './note-query.ts';
export type {
  BatchRemoveResult,
  BatchTagOptions,
  BatchTagResult,
  BatchTargetOptions,
  NoteFilterCriteria,
  SortOrder,
  TagFilterMode,
  TagStat,
  TagStatsOptions,
} from './models/features.ts';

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
  /** Single tag filter; shorthand for `tags: [tag]`. */
  tag?: string;
  /** One or more tag filters; combined with `tag` when both are supplied. */
  tags?: string | readonly string[];
  /** How multiple tag filters combine: `any` (default) or `all`. */
  tagMode?: TagFilterMode;
  /** Result ordering: `recency` (default), `title` or `id`. */
  sort?: SortOrder;
}

export interface FilterOptions {
  limit?: number;
}

function collectSearchTagInput(options: SearchOptions): unknown {
  const { tag, tags } = options;
  if (tag === undefined) return tags;
  if (tags === undefined) return tag;
  if (Array.isArray(tags)) return [tag, ...tags];
  return [tag, tags];
}

/**
 * Orchestrates note use cases over a {@link NoteStore}.
 *
 * The service itself only coordinates: validation and note construction live
 * in `note.ts`, collection updates in `note-collection.ts`, query helpers in
 * `note-query.ts`, tagging/search/batch features in `features/` and settings
 * projection in `models/config.ts`.
 */
export class NotesService {
  readonly config: AppConfig;
  private readonly store: NoteStore;
  private readonly now: () => Date;
  private readonly generateId: (options: { prefix: string; length: number }) => string;

  constructor(options: NotesServiceOptions) {
    const opts = requireObject(options, 'NotesService options') as unknown as NotesServiceOptions;
    const { store, config } = opts;
    if (
      !isPlainObject(store) ||
      typeof store.readAll !== 'function' ||
      typeof store.writeAll !== 'function'
    ) {
      throw new ValidationError('NotesService requires a store with readAll() and writeAll()');
    }
    if (!isPlainObject(config) || !isPlainObject(config.notes)) {
      throw new ValidationError('NotesService requires a resolved configuration');
    }
    const notes = config.notes as unknown as Record<string, unknown>;
    validateNoteLimits(notes, 'config.notes');
    const maxListLimit = requireIntegerInRange(notes.maxListLimit, 'config.notes.maxListLimit', {
      min: 1,
      max: CONFIG_BOUNDS.maxListLimit.max,
    });
    requireIntegerInRange(notes.defaultListLimit, 'config.notes.defaultListLimit', {
      min: 1,
      max: maxListLimit,
    });
    const now = opts.now === undefined ? (): Date => new Date() : requireFunction(opts.now, 'NotesService now');
    const generateId =
      opts.generateId === undefined
        ? (idOptions: { prefix: string; length: number }): string => createId(idOptions)
        : requireFunction(opts.generateId, 'NotesService generateId');
    this.store = store;
    this.config = config;
    this.now = now as () => Date;
    this.generateId = generateId as (idOptions: { prefix: string; length: number }) => string;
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
    // Validate the input before touching storage so bad requests fail fast.
    normalizeNoteInput(input, this.limits);
    const notes = await this.store.readAll();
    const note = this.buildNewNote(input, notes);
    await this.store.writeAll(appendNote(notes, note));
    return note;
  }

  async list(options: ListOptions = {}): Promise<NoteSummary[]> {
    const opts = requireObject(options, 'list options') as unknown as ListOptions;
    const limit = this.resolveLimit(opts.limit);
    const tagFilter =
      opts.tag === undefined ? undefined : normalizeTag(opts.tag, this.limits, 'tag filter');
    const notes = await this.store.readAll();
    const filtered = tagFilter === undefined ? [...notes] : filterNotesByTag(notes, tagFilter);
    return summarizeNotes(sortByRecency(filtered).slice(0, limit));
  }

  async get(idOrPrefix: string): Promise<Note> {
    const query = requireString(idOrPrefix, 'note id', { min: 1, max: MAX_LOOKUP_ID_LENGTH });
    const notes = await this.store.readAll();
    return resolveNote(notes, query);
  }

  /**
   * Search notes by free text with optional tag filters and ordering.
   * The query remains required for backwards compatibility; use
   * {@link NotesService.filter} for tag-only queries.
   */
  async search(query: string, options: SearchOptions = {}): Promise<NoteSummary[]> {
    const opts = requireObject(options, 'search options') as unknown as SearchOptions;
    const normalizedQuery = requireString(query, 'search query', { min: 1, max: MAX_SEARCH_QUERY_LENGTH });
    const limit = this.resolveLimit(opts.limit);
    const criteria = normalizeFilterCriteria(
      {
        query: normalizedQuery,
        tags: collectSearchTagInput(opts),
        tagMode: opts.tagMode,
        sort: opts.sort,
      },
      this.limits,
    );
    const notes = await this.store.readAll();
    const matches = filterNotes(notes, criteria, { limits: this.limits });
    return summarizeNotes(matches.slice(0, limit));
  }

  /**
   * Filter notes with structured criteria. Requires at least one criterion
   * (a non-blank query or at least one tag); an empty criteria object throws
   * `VALIDATION_ERROR` instead of matching everything.
   */
  async filter(criteria: NoteFilterCriteria, options: FilterOptions = {}): Promise<NoteSummary[]> {
    const opts = requireObject(options, 'filter options') as unknown as FilterOptions;
    const limit = this.resolveLimit(opts.limit);
    const normalized = normalizeFilterCriteria(criteria, this.limits);
    const notes = await this.store.readAll();
    const matches = filterNotes(notes, normalized, { limits: this.limits });
    return summarizeNotes(matches.slice(0, limit));
  }

  /**
   * Aggregate tag usage counts, most used first with ties broken by tag name.
   * Returns an empty list when there are no notes.
   */
  async listTags(options: TagStatsOptions = {}): Promise<TagStat[]> {
    const opts = requireObject(options, 'tag stats options') as unknown as TagStatsOptions;
    const notes = await this.store.readAll();
    return collectTagStats(notes, opts);
  }

  async remove(idOrPrefix: string): Promise<Note> {
    const query = requireString(idOrPrefix, 'note id', { min: 1, max: MAX_LOOKUP_ID_LENGTH });
    const notes = await this.store.readAll();
    const target = resolveNote(notes, query);
    await this.store.writeAll(removeNoteById(notes, target.id));
    return target;
  }

  /**
   * Remove several notes atomically. An empty target list is a no-op (no
   * write). `strict` mode (default) fails before writing when any target is
   * missing; `best-effort` skips missing targets and reports them.
   */
  async batchRemove(
    targets: readonly string[],
    options: BatchTargetOptions = {},
  ): Promise<BatchRemoveResult> {
    const opts = requireObject(options, 'batch options') as unknown as BatchTargetOptions;
    const normalizedTargets = requireBatchTargets(targets);
    const notes = await this.store.readAll();
    const result = removeNotesByIds(notes, normalizedTargets, { mode: opts.mode });
    if (result.removed.length > 0) {
      await this.store.writeAll(result.notes);
    }
    return result;
  }

  /**
   * Add tags to several notes in one write. Notes already carrying all tags
   * are left untouched (reported in `unchanged`) and no write occurs when
   * nothing changed.
   */
  async batchAddTags(
    targets: readonly string[],
    tags: readonly string[] | string,
    options: BatchTagOptions = {},
  ): Promise<BatchTagResult> {
    return this.runTagBatch(targets, tags, options, 'add');
  }

  /**
   * Remove tags from several notes in one write. Notes without any of the
   * tags are left untouched (reported in `unchanged`).
   */
  async batchRemoveTags(
    targets: readonly string[],
    tags: readonly string[] | string,
    options: BatchTagOptions = {},
  ): Promise<BatchTagResult> {
    return this.runTagBatch(targets, tags, options, 'remove');
  }

  private async runTagBatch(
    targets: readonly string[],
    tags: readonly string[] | string,
    options: BatchTagOptions,
    action: 'add' | 'remove',
  ): Promise<BatchTagResult> {
    const opts = requireObject(options, 'batch options') as unknown as BatchTagOptions;
    const normalizedTargets = requireBatchTargets(targets);
    const normalizedTags = requireBatchTags(tags, this.limits);
    const notes = await this.store.readAll();
    const operationOptions: BatchTagOptions = {
      mode: opts.mode,
      now: opts.now ?? this.now(),
      limits: this.limits,
    };
    const result =
      action === 'add'
        ? addTagsToNotes(notes, normalizedTargets, normalizedTags, operationOptions)
        : removeTagsFromNotes(notes, normalizedTargets, normalizedTags, operationOptions);
    if (result.updated.length > 0) {
      await this.store.writeAll(result.notes);
    }
    return result;
  }

  private resolveLimit(limit: number | undefined): number {
    const settings = this.settings;
    return requireLimit(limit, 'limit', {
      defaultValue: settings.defaultListLimit,
      max: settings.maxListLimit,
    });
  }

  private buildNewNote(input: CreateNoteInput, existing: readonly Note[]): Note {
    const settings = this.settings;
    const fields = normalizeNoteInput(input, settings.limits);
    const existingIds = collectNoteIds(existing);
    const { idPrefix, idLength } = settings;
    const now = this.now();
    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
      const candidateId = this.generateId({ prefix: idPrefix, length: idLength });
      if (typeof candidateId !== 'string' || candidateId.length === 0 || !isValidId(candidateId)) {
        throw new StorageError('ID generator returned an invalid id', {
          attempt,
          received: typeof candidateId === 'string' ? candidateId : typeof candidateId,
        });
      }
      if (existingIds.has(candidateId)) continue;
      return buildNote(fields, candidateId, now);
    }
    throw new StorageError(`Unable to generate a unique note id after ${MAX_ID_ATTEMPTS} attempts`, {
      attempts: MAX_ID_ATTEMPTS,
    });
  }
}
