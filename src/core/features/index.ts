/**
 * Feature modules layered on top of the core note model:
 * tagging statistics/filters, structured search/filtering and batch mutations.
 */

export {
  collectTagStats,
  filterNotesByTags,
  normalizeTagFilters,
} from './tags.ts';
export type { TagFilterOptions } from './tags.ts';

export { filterNotes, normalizeFilterCriteria, sortNotes } from './search.ts';
export type { FilterNotesOptions, NormalizedFilterCriteria } from './search.ts';

export {
  addTagsToNotes,
  BATCH_REMOVE_OPTION_KEYS,
  BATCH_TAG_OPTION_KEYS,
  removeNotesByIds,
  removeTagsFromNotes,
  requireBatchTags,
  requireBatchTargets,
} from './batch.ts';

export type {
  BatchAction,
  BatchMode,
  BatchRemoveResult,
  BatchTagOptions,
  BatchTagResult,
  BatchTargetOptions,
  NoteFilterCriteria,
  SortOrder,
  TagFilterMode,
  TagStat,
  TagStatsOptions,
} from '../models/features.ts';
export { BATCH_ACTIONS, BATCH_MODES, SORT_ORDERS, TAG_FILTER_MODES } from '../models/features.ts';
