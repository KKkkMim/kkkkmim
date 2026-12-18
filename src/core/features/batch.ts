import { NotFoundError, ValidationError } from '../errors.ts';
import { MAX_BATCH_TARGETS } from '../constants.ts';
import { BATCH_MODES } from '../models/features.ts';
import type {
  BatchMode,
  BatchRemoveResult,
  BatchTagOptions,
  BatchTagResult,
  BatchTargetOptions,
} from '../models/features.ts';
import type { Note, NoteLimits } from '../models/note.ts';
import { DEFAULT_NOTE_LIMITS, normalizeTag, validateNoteLimits } from '../note.ts';
import { requireNoteList } from '../note-collection.ts';
import { resolveNote } from '../note-query.ts';
import {
  describeType,
  rejectUnknownKeys,
  requireChoice,
  requireObject,
  requireString,
} from '../validators.ts';
import { toIsoTimestamp } from '../../utils/dates.ts';
import { MAX_LOOKUP_ID_LENGTH } from '../../utils/ids.ts';
import { compareStrings, normalizeTagText } from '../../utils/text.ts';

/**
 * Batch operation helpers (remove, add tags, remove tags).
 *
 * Edge-case contract:
 * - Target lists and tag sets may be empty: both are explicit no-ops that
 *   leave notes untouched and report no updates.
 * - Duplicate targets (including a full id and a prefix resolving to the same
 *   note) collapse to one operation; duplicates in the tag set collapse too.
 * - `strict` mode (default) resolves every target before any change and fails
 *   with `NOT_FOUND` when a target matches nothing, so callers never receive a
 *   partial batch. `best-effort` mode skips missing targets and reports them
 *   in `skipped`; ambiguous prefixes still fail with `VALIDATION_ERROR`.
 * - Tags are trimmed, NFC-normalized, lowercased and appended in sorted code
 *   unit order, giving deterministic results regardless of input order.
 * - Notes whose tags do not actually change are reported in `unchanged` and
 *   keep their original `updatedAt`.
 * - `updatedAt` never moves backwards: if the supplied clock is older than a
 *   note's current `updatedAt`, the existing timestamp is kept.
 */

export const BATCH_REMOVE_OPTION_KEYS = ['mode'] as const;
export const BATCH_TAG_OPTION_KEYS = ['mode', 'now', 'limits'] as const;

/**
 * Validate a batch target list and return a trimmed copy.
 * Non-array input, non-string entries and oversized lists are rejected.
 */
export function requireBatchTargets(targets: unknown, label = 'batch targets'): string[] {
  if (!Array.isArray(targets)) {
    throw new ValidationError(`${label} must be an array of strings`, {
      label,
      received: describeType(targets),
    });
  }
  if (targets.length > MAX_BATCH_TARGETS) {
    throw new ValidationError(`${label} accepts at most ${MAX_BATCH_TARGETS} entries`, {
      label,
      max: MAX_BATCH_TARGETS,
      received: targets.length,
    });
  }
  const normalized: string[] = [];
  for (let index = 0; index < targets.length; index += 1) {
    normalized.push(
      requireString(targets[index], `${label}[${index}]`, { min: 1, max: MAX_LOOKUP_ID_LENGTH }),
    );
  }
  return normalized;
}

/**
 * Validate and canonicalize a batch tag set. Accepts a single tag or a list;
 * returns a duplicate-free array sorted by code unit order.
 */
export function requireBatchTags(
  tags: unknown,
  limits: NoteLimits = DEFAULT_NOTE_LIMITS,
  label = 'tag',
): string[] {
  const validatedLimits = validateNoteLimits(limits);
  let raw: readonly unknown[];
  let isList: boolean;
  if (typeof tags === 'string') {
    raw = [tags];
    isList = false;
  } else if (Array.isArray(tags)) {
    raw = tags;
    isList = true;
  } else {
    throw new ValidationError(`${label} must be a string or an array of strings`, {
      label,
      received: describeType(tags),
    });
  }
  const unique = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const itemLabel = isList ? `${label}[${index}]` : label;
    unique.add(normalizeTag(raw[index], validatedLimits, itemLabel));
  }
  if (unique.size > validatedLimits.maxTags) {
    throw new ValidationError(
      `batch operation accepts at most ${validatedLimits.maxTags} unique tag(s)`,
      { maxTags: validatedLimits.maxTags, received: unique.size },
    );
  }
  return [...unique].sort(compareStrings);
}

function resolveBatchMode(opts: Record<string, unknown>): BatchMode {
  return opts.mode === undefined
    ? 'strict'
    : requireChoice(opts.mode, 'batch mode', BATCH_MODES);
}

interface ResolvedTargets {
  /** Matched notes, deduplicated, in order of first reference. */
  readonly matched: readonly Note[];
  /** Targets that matched no note (best-effort mode only). */
  readonly skipped: readonly string[];
}

function resolveTargets(
  list: readonly Note[],
  targets: readonly string[],
  mode: BatchMode,
): ResolvedTargets {
  const matched: Note[] = [];
  const seenIds = new Set<string>();
  const skipped: string[] = [];
  for (const target of targets) {
    let note: Note;
    try {
      note = resolveNote(list, target);
    } catch (error) {
      if (mode === 'best-effort' && error instanceof NotFoundError) {
        skipped.push(target);
        continue;
      }
      throw error;
    }
    if (!seenIds.has(note.id)) {
      seenIds.add(note.id);
      matched.push(note);
    }
  }
  return { matched, skipped };
}

function freezeRemoveResult(
  notes: readonly Note[],
  removed: readonly Note[],
  skipped: readonly string[],
): BatchRemoveResult {
  return Object.freeze({
    notes: Object.freeze([...notes]),
    removed: Object.freeze([...removed]),
    skipped: Object.freeze([...skipped]),
  });
}

function freezeTagResult(
  notes: readonly Note[],
  updated: readonly Note[],
  unchanged: readonly string[],
  skipped: readonly string[],
): BatchTagResult {
  return Object.freeze({
    notes: Object.freeze([...notes]),
    updated: Object.freeze([...updated]),
    unchanged: Object.freeze([...unchanged]),
    skipped: Object.freeze([...skipped]),
  });
}

/**
 * Remove several notes in one pass.
 *
 * Returns the remaining notes and the removed records without mutating the
 * input list; callers persist `result.notes` only when `removed` is non-empty.
 */
export function removeNotesByIds(
  notes: readonly Note[],
  targets: unknown,
  options: BatchTargetOptions = {},
): BatchRemoveResult {
  const list = requireNoteList(notes);
  const opts = requireObject(options, 'batch options');
  rejectUnknownKeys(opts, BATCH_REMOVE_OPTION_KEYS, 'batch options');
  const mode = resolveBatchMode(opts);
  const normalizedTargets = requireBatchTargets(targets);
  if (normalizedTargets.length === 0) {
    return freezeRemoveResult(list, [], []);
  }
  const { matched, skipped } = resolveTargets(list, normalizedTargets, mode);
  const removedIds = new Set(matched.map((note) => note.id));
  const remaining = list.filter((note) => !removedIds.has(note.id));
  return freezeRemoveResult(remaining, matched, skipped);
}

/**
 * Add one or more tags to several notes.
 */
export function addTagsToNotes(
  notes: readonly Note[],
  targets: unknown,
  tags: unknown,
  options: BatchTagOptions = {},
): BatchTagResult {
  return applyTagBatch(notes, targets, tags, 'add', options);
}

/**
 * Remove one or more tags from several notes.
 */
export function removeTagsFromNotes(
  notes: readonly Note[],
  targets: unknown,
  tags: unknown,
  options: BatchTagOptions = {},
): BatchTagResult {
  return applyTagBatch(notes, targets, tags, 'remove', options);
}

function nextTimestamp(note: Note, nowIso: string): string {
  const current = Date.parse(note.updatedAt);
  if (Number.isFinite(current) && Date.parse(nowIso) < current) return note.updatedAt;
  return nowIso;
}

function applyTagBatch(
  notes: readonly Note[],
  targets: unknown,
  tags: unknown,
  action: 'add' | 'remove',
  options: BatchTagOptions,
): BatchTagResult {
  const list = requireNoteList(notes);
  const opts = requireObject(options, 'batch tag options');
  rejectUnknownKeys(opts, BATCH_TAG_OPTION_KEYS, 'batch tag options');
  const mode = resolveBatchMode(opts);
  const limits =
    opts.limits === undefined ? DEFAULT_NOTE_LIMITS : validateNoteLimits(opts.limits as NoteLimits);
  const now = opts.now === undefined ? new Date() : opts.now;
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new ValidationError('batch timestamp must be a valid Date', {
      received: describeType(now),
    });
  }
  const normalizedTargets = requireBatchTargets(targets);
  const normalizedTags = requireBatchTags(tags, limits);
  if (normalizedTargets.length === 0 || normalizedTags.length === 0) {
    return freezeTagResult(list, [], [], []);
  }

  const { matched, skipped } = resolveTargets(list, normalizedTargets, mode);
  const tagSet = new Set(normalizedTags);
  const nowIso = toIsoTimestamp(now);
  const updatedById = new Map<string, Note>();
  const unchanged: string[] = [];

  for (const note of matched) {
    const currentTags = Array.isArray(note.tags) ? [...note.tags] : [];
    const currentCanonical = new Set(currentTags.map((tag) => normalizeTagText(String(tag))));
    let nextTags: string[];
    if (action === 'add') {
      const additions = normalizedTags.filter((tag) => !currentCanonical.has(tag));
      if (additions.length === 0) {
        unchanged.push(note.id);
        continue;
      }
      nextTags = [...currentTags, ...additions];
      if (nextTags.length > limits.maxTags) {
        throw new ValidationError(
          `note "${note.id}" would have ${nextTags.length} tag(s), exceeding the limit of ${limits.maxTags}`,
          { id: note.id, maxTags: limits.maxTags, received: nextTags.length },
        );
      }
    } else {
      nextTags = currentTags.filter((tag) => !tagSet.has(normalizeTagText(String(tag))));
      if (nextTags.length === currentTags.length) {
        unchanged.push(note.id);
        continue;
      }
    }
    const nextNote: Note = Object.freeze({
      ...note,
      tags: Object.freeze(nextTags),
      updatedAt: nextTimestamp(note, nowIso),
    });
    updatedById.set(note.id, nextNote);
  }

  const resultNotes = list.map((note) => updatedById.get(note.id) ?? note);
  const updated = matched
    .map((note) => updatedById.get(note.id))
    .filter((note): note is Note => note !== undefined);
  return freezeTagResult(resultNotes, updated, unchanged, skipped);
}
