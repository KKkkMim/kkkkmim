import { ValidationError } from '../errors.ts';
import { CONFIG_BOUNDS, MAX_TAG_FILTERS } from '../constants.ts';
import { TAG_FILTER_MODES } from '../models/features.ts';
import type { TagFilterMode, TagStat, TagStatsOptions } from '../models/features.ts';
import type { Note, NoteLimits } from '../models/note.ts';
import { DEFAULT_NOTE_LIMITS, normalizeTag, validateNoteLimits } from '../note.ts';
import { requireNoteList } from '../note-collection.ts';
import {
  describeType,
  rejectUnknownKeys,
  requireChoice,
  requireIntegerInRange,
  requireObject,
} from '../validators.ts';
import { compareStrings, normalizeTagText } from '../../utils/text.ts';

/**
 * Tagging feature helpers.
 *
 * Edge-case contract:
 * - Filter inputs accept a single tag or a list; tags are trimmed,
 *   NFC-normalized and lowercased, and duplicates collapse to one entry.
 * - The normalized filter set is sorted by code unit order, so the same set
 *   always produces the same canonical form regardless of input order.
 * - An empty filter set is a valid request that matches **no** notes. It is
 *   never treated as "match everything".
 * - Tag statistics ignore blank tags, fold canonically equivalent spellings
 *   (`É` and `e\u0301`) into one entry, count each tag at most once per note
 *   and sort by count descending, then tag ascending.
 */

export interface TagFilterOptions {
  /** `any` (default) or `all` when several filter tags are supplied. */
  readonly mode?: TagFilterMode;
  /** Limits applied when normalizing filter tags (defaults to note defaults). */
  readonly limits?: NoteLimits;
}

const TAG_FILTER_OPTION_KEYS = ['mode', 'limits'] as const;
const TAG_STATS_OPTION_KEYS = ['minCount', 'limit'] as const;

/**
 * Normalize one tag filter or a list of tag filters into a canonical,
 * duplicate-free, sorted array.
 */
export function normalizeTagFilters(
  input: unknown,
  limits: NoteLimits = DEFAULT_NOTE_LIMITS,
  label = 'tag filter',
): string[] {
  const validatedLimits = validateNoteLimits(limits);
  if (input === undefined) return [];
  let raw: readonly unknown[];
  let isList: boolean;
  if (typeof input === 'string') {
    raw = [input];
    isList = false;
  } else if (Array.isArray(input)) {
    raw = input;
    isList = true;
  } else {
    throw new ValidationError(`${label} must be a string or an array of strings`, {
      label,
      received: describeType(input),
    });
  }
  if (raw.length > MAX_TAG_FILTERS) {
    throw new ValidationError(`${label} accepts at most ${MAX_TAG_FILTERS} tags`, {
      label,
      max: MAX_TAG_FILTERS,
      received: raw.length,
    });
  }
  const unique = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const itemLabel = isList ? `${label}[${index}]` : label;
    unique.add(normalizeTag(raw[index], validatedLimits, itemLabel));
  }
  // Sort so `[Beta, alpha]` and `[alpha, beta]` canonicalize identically.
  return [...unique].sort(compareStrings);
}

/**
 * Filter notes by one or more normalized tags.
 *
 * An empty filter set returns an empty list (never all notes). Notes are
 * returned in their input order; results with equal tags are not reordered.
 */
export function filterNotesByTags(
  notes: readonly Note[],
  tags: string | readonly string[] | undefined,
  options: TagFilterOptions = {},
): Note[] {
  const list = requireNoteList(notes);
  const opts = requireObject(options, 'tag filter options');
  rejectUnknownKeys(opts, TAG_FILTER_OPTION_KEYS, 'tag filter options');
  const mode =
    opts.mode === undefined ? 'any' : requireChoice(opts.mode, 'tag mode', TAG_FILTER_MODES);
  const limits = (opts.limits as NoteLimits | undefined) ?? DEFAULT_NOTE_LIMITS;
  const filters = normalizeTagFilters(tags, limits);
  if (filters.length === 0) return [];
  return list.filter((note) => {
    const noteTags = new Set(
      (Array.isArray(note.tags) ? note.tags : []).map((tag) => normalizeTagText(String(tag))),
    );
    if (mode === 'all') return filters.every((tag) => noteTags.has(tag));
    return filters.some((tag) => noteTags.has(tag));
  });
}

/**
 * Aggregate tag usage across notes.
 *
 * Unknown option keys are rejected; `minCount` and `limit` must be integers
 * in `[1, maxListLimit]`. Empty note lists produce an empty list.
 */
export function collectTagStats(notes: readonly Note[], options: TagStatsOptions = {}): TagStat[] {
  const list = requireNoteList(notes);
  const opts = requireObject(options, 'tag stats options');
  rejectUnknownKeys(opts, TAG_STATS_OPTION_KEYS, 'tag stats options');
  const max = CONFIG_BOUNDS.maxListLimit.max;
  const minCount =
    opts.minCount === undefined
      ? 1
      : requireIntegerInRange(opts.minCount, 'minCount', { min: 1, max });
  const limit =
    opts.limit === undefined
      ? undefined
      : requireIntegerInRange(opts.limit, 'tag stats limit', { min: 1, max });

  const counts = new Map<string, number>();
  for (const note of list) {
    const seen = new Set<string>();
    const noteTags = Array.isArray(note.tags) ? note.tags : [];
    for (const rawTag of noteTags) {
      if (typeof rawTag !== 'string') continue;
      const tag = normalizeTagText(rawTag);
      if (tag.length === 0 || seen.has(tag)) continue;
      seen.add(tag);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  const stats = [...counts.entries()]
    .map(([tag, count]) => Object.freeze({ tag, count }))
    .filter((entry) => entry.count >= minCount)
    .sort((left, right) => right.count - left.count || compareStrings(left.tag, right.tag));
  return limit === undefined ? stats : stats.slice(0, limit);
}
