import {
  DEFAULT_ID_SUFFIX_LENGTH,
  MAX_ID_LENGTH,
  MAX_PREFIX_LENGTH,
  MIN_ID_LENGTH,
} from '../utils/ids.ts';

/** Schema version of the configuration document. */
export const CONFIG_VERSION = 1;
/** Format version of the persisted notes document. */
export const STORE_FORMAT_VERSION = 1;

/** Default prefix and suffix length used when generating note ids. */
export const DEFAULT_ID_PREFIX = 'n';
export const DEFAULT_ID_LENGTH = DEFAULT_ID_SUFFIX_LENGTH;
/** How often note creation retries a colliding generated id before failing. */
export const MAX_ID_ATTEMPTS = 5;

/** Default number of characters kept in a note preview. */
export const DEFAULT_PREVIEW_LENGTH = 80;
/** Maximum accepted length of a search query. */
export const MAX_SEARCH_QUERY_LENGTH = 200;
/** Maximum number of tag filters accepted in one query. */
export const MAX_TAG_FILTERS = 50;
/** Maximum number of targets accepted in a single batch operation. */
export const MAX_BATCH_TARGETS = 500;

export interface NumericBound {
  readonly min: number;
  readonly max: number;
}

export type ConfigBoundKey =
  | 'maxListLimit'
  | 'maxTitleLength'
  | 'maxBodyLength'
  | 'maxTagLength'
  | 'maxTags'
  | 'idLength'
  | 'fileNameLength'
  | 'directoryLength'
  | 'idPrefixLength';

/**
 * Numeric bounds enforced when validating configuration values.
 * `defaultListLimit` is additionally capped by the resolved `maxListLimit`.
 */
export const CONFIG_BOUNDS: Readonly<Record<ConfigBoundKey, NumericBound>> = Object.freeze({
  maxListLimit: Object.freeze({ min: 1, max: 1000 }),
  maxTitleLength: Object.freeze({ min: 1, max: 1000 }),
  maxBodyLength: Object.freeze({ min: 1, max: 100000 }),
  maxTagLength: Object.freeze({ min: 1, max: 100 }),
  maxTags: Object.freeze({ min: 0, max: 100 }),
  idLength: Object.freeze({ min: MIN_ID_LENGTH, max: MAX_ID_LENGTH }),
  fileNameLength: Object.freeze({ min: 1, max: 128 }),
  directoryLength: Object.freeze({ min: 1, max: 260 }),
  idPrefixLength: Object.freeze({ min: 0, max: MAX_PREFIX_LENGTH }),
});
