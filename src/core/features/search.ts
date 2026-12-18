import { ValidationError } from '../errors.ts';
import { MAX_SEARCH_QUERY_LENGTH } from '../constants.ts';
import { SORT_ORDERS, TAG_FILTER_MODES } from '../models/features.ts';
import type {
  NoteFilterCriteria,
  SortOrder,
  TagFilterMode,
} from '../models/features.ts';
import type { Note, NoteLimits } from '../models/note.ts';
import { DEFAULT_NOTE_LIMITS, matchesQuery } from '../note.ts';
import { requireNoteList } from '../note-collection.ts';
import {
  describeType,
  rejectUnknownKeys,
  requireChoice,
  requireObject,
} from '../validators.ts';
import { compareStrings, normalizeForSearch } from '../../utils/text.ts';
import { filterNotesByTags, normalizeTagFilters } from './tags.ts';

/**
 * Search and filtering feature helpers.
 *
 * Edge-case contract:
 * - Criteria must contain a query or at least one tag; an empty criteria
 *   object is rejected instead of silently matching every note.
 * - A blank query is treated as absent, so tag-only filters work.
 * - Matching is Unicode-aware (`NFC` + lowercase), so canonically equivalent
 *   spellings and non-ASCII case variants match consistently.
 * - Ordering is deterministic: every sort order breaks ties by recency and
 *   finally by id.
 */

const CRITERIA_KEYS = ['query', 'tags', 'tagMode', 'sort'] as const;
const FILTER_NOTES_OPTION_KEYS = ['limits'] as const;

/** Validated, canonical form of {@link NoteFilterCriteria}. */
export interface NormalizedFilterCriteria {
  readonly query: string;
  readonly tags: readonly string[];
  readonly tagMode: TagFilterMode;
  readonly sort: SortOrder;
}

export interface FilterNotesOptions {
  readonly limits?: NoteLimits;
}

/**
 * Validate and canonicalize filter criteria.
 *
 * - `query`: trimmed, optional (`''` when absent or blank), bounded length.
 * - `tags`: normalized, deduplicated, sorted; empty set is dropped.
 * - `tagMode`: `any` (default) or `all`.
 * - `sort`: `recency` (default), `title` or `id`.
 */
export function normalizeFilterCriteria(
  criteria: unknown,
  limits: NoteLimits = DEFAULT_NOTE_LIMITS,
): NormalizedFilterCriteria {
  const source = requireObject(criteria, 'filter criteria');
  rejectUnknownKeys(source, CRITERIA_KEYS, 'filter criteria');

  let query = '';
  const rawQuery = source.query;
  if (rawQuery !== undefined) {
    if (typeof rawQuery !== 'string') {
      throw new ValidationError('search query must be a string', {
        label: 'search query',
        received: describeType(rawQuery),
      });
    }
    query = rawQuery.trim();
    if (query.length > MAX_SEARCH_QUERY_LENGTH) {
      throw new ValidationError(
        `search query must be at most ${MAX_SEARCH_QUERY_LENGTH} characters long`,
        { max: MAX_SEARCH_QUERY_LENGTH, actual: query.length },
      );
    }
  }

  const tags = normalizeTagFilters(source.tags, limits, 'tag filter');
  const tagMode =
    source.tagMode === undefined
      ? 'any'
      : requireChoice(source.tagMode, 'tag mode', TAG_FILTER_MODES);
  const sort =
    source.sort === undefined ? 'recency' : requireChoice(source.sort, 'sort order', SORT_ORDERS);

  if (query.length === 0 && tags.length === 0) {
    throw new ValidationError('filter criteria requires a query or at least one tag', {
      received: query.length === 0 ? 'no query and no tags' : 'empty criteria',
    });
  }

  return Object.freeze({
    query,
    tags: Object.freeze(tags) as readonly string[],
    tagMode,
    sort,
  });
}

function titleKey(note: Note): string {
  return normalizeForSearch(typeof note.title === 'string' ? note.title : '');
}

function compareRecency(left: Note, right: Note): number {
  const updated = Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
  if (updated !== 0) return updated;
  const created = Date.parse(right.createdAt) - Date.parse(left.createdAt);
  if (created !== 0) return created;
  return compareStrings(left.id, right.id);
}

const SORT_COMPARATORS: Readonly<Record<SortOrder, (left: Note, right: Note) => number>> =
  Object.freeze({
    recency: compareRecency,
    title: (left, right) => {
      const byTitle = compareStrings(titleKey(left), titleKey(right));
      return byTitle !== 0 ? byTitle : compareRecency(left, right);
    },
    id: (left, right) => compareStrings(left.id, right.id),
  });

/**
 * Return a new array ordered by the requested sort order. The input array is
 * never mutated. Ties always fall back to recency and then id.
 */
export function sortNotes(notes: readonly Note[], sort: SortOrder = 'recency'): Note[] {
  const list = requireNoteList(notes);
  const raw: unknown = sort;
  const order = raw === undefined ? 'recency' : requireChoice(raw, 'sort order', SORT_ORDERS);
  return [...list].sort(SORT_COMPARATORS[order]);
}

/**
 * Apply structured criteria to a note list: optional free-text query, optional
 * tag filters (any/all), then deterministic ordering.
 *
 * An empty tag set is ignored (it does not zero out query matches); use
 * {@link normalizeFilterCriteria} to require at least one criterion.
 */
export function filterNotes(
  notes: readonly Note[],
  criteria: NoteFilterCriteria,
  options: FilterNotesOptions = {},
): Note[] {
  const list = requireNoteList(notes);
  const opts = requireObject(options, 'filter notes options');
  rejectUnknownKeys(opts, FILTER_NOTES_OPTION_KEYS, 'filter notes options');
  const limits = (opts.limits as NoteLimits | undefined) ?? DEFAULT_NOTE_LIMITS;
  const normalized = normalizeFilterCriteria(criteria, limits);

  let matches: Note[] = [...list];
  if (normalized.query.length > 0) {
    matches = matches.filter((note) => matchesQuery(note, normalized.query));
  }
  if (normalized.tags.length > 0) {
    matches = filterNotesByTags(matches, normalized.tags, {
      mode: normalized.tagMode,
      limits,
    });
  }
  return sortNotes(matches, normalized.sort);
}
