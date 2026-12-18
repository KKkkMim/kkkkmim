/**
 * Feature model types: tagging, search/filtering and batch operations.
 * Behavioural implementations live under `src/core/features/`.
 */

import type { Note, NoteLimits } from './note.ts';

/** How a list of tag filters is combined. */
export const TAG_FILTER_MODES = ['any', 'all'] as const;
export type TagFilterMode = (typeof TAG_FILTER_MODES)[number];

/** Result orderings supported by search and filtering. */
export const SORT_ORDERS = ['recency', 'title', 'id'] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

/** How batch operations treat targets that match no note. */
export const BATCH_MODES = ['strict', 'best-effort'] as const;
export type BatchMode = (typeof BATCH_MODES)[number];

/** Supported batch sub-actions. */
export const BATCH_ACTIONS = ['remove', 'tag', 'untag'] as const;
export type BatchAction = (typeof BATCH_ACTIONS)[number];

/** One aggregated tag entry returned by tag statistics. */
export interface TagStat {
  /** Canonical (lowercased, NFC-composed) tag. */
  readonly tag: string;
  /** Number of notes carrying the tag (counted once per note). */
  readonly count: number;
}

export interface TagStatsOptions {
  /** Only include tags carried by at least this many notes (default 1). */
  readonly minCount?: number;
  /** Maximum number of entries to return; omit for no limit. */
  readonly limit?: number;
}

/**
 * Structured search/filter criteria. `query` is optional so callers can
 * filter by tags alone, but at least one criterion (query or tag) is required.
 */
export interface NoteFilterCriteria {
  /** Free-text query matched against title, body and tags. */
  readonly query?: string;
  /** One tag or a list of tags; duplicates collapse to one canonical entry. */
  readonly tags?: string | readonly string[];
  /** `any` (default) matches notes with at least one tag; `all` requires every tag. */
  readonly tagMode?: TagFilterMode;
  /** Result ordering (default `recency`). */
  readonly sort?: SortOrder;
}

export interface BatchTargetOptions {
  /** `strict` (default) fails when any target is missing; `best-effort` skips them. */
  readonly mode?: BatchMode;
}

export interface BatchTagOptions extends BatchTargetOptions {
  /** Timestamp used for `updatedAt`; defaults to the current time. */
  readonly now?: Date;
  /** Note limits applied to tag validation; defaults to the note defaults. */
  readonly limits?: NoteLimits;
}

export interface BatchRemoveResult {
  /** Remaining notes in their original order. */
  readonly notes: readonly Note[];
  /** Removed notes in order of first reference; duplicate targets appear once. */
  readonly removed: readonly Note[];
  /** Targets that matched no note (only populated in `best-effort` mode). */
  readonly skipped: readonly string[];
}

export interface BatchTagResult {
  /** Notes after the operation, in their original order. */
  readonly notes: readonly Note[];
  /** Notes that actually changed, in target order of first reference. */
  readonly updated: readonly Note[];
  /** Ids of matched notes that already satisfied the request. */
  readonly unchanged: readonly string[];
  /** Targets that matched no note (only populated in `best-effort` mode). */
  readonly skipped: readonly string[];
}
