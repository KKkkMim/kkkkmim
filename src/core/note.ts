import { ValidationError } from './errors.ts';
import { CONFIG_BOUNDS, DEFAULT_ID_LENGTH, DEFAULT_ID_PREFIX, DEFAULT_PREVIEW_LENGTH } from './constants.ts';
import type {
  CreateNoteInput,
  CreateNoteOptions,
  NormalizedNoteInput,
  Note,
  NoteLimits,
  NoteSummary,
} from './models/note.ts';
import { DEFAULT_NOTE_LIMITS } from './models/note.ts';
import {
  requireIdentifier,
  requireIntegerInRange,
  requireNonEmptyString,
  requireObject,
  requireStringArray,
  requireText,
  rejectUnknownKeys,
} from './validators.ts';
import { createId, requireId } from '../utils/ids.ts';
import { requireIsoTimestamp, toIsoTimestamp } from '../utils/dates.ts';
import { describeType, requireString } from '../utils/validate.ts';
import { normalizeForSearch, normalizeTagText } from '../utils/text.ts';

export type {
  CreateNoteInput,
  CreateNoteOptions,
  NormalizedNoteInput,
  Note,
  NoteLimits,
  NoteSummary,
} from './models/note.ts';
export { DEFAULT_NOTE_LIMITS } from './models/note.ts';
export { DEFAULT_PREVIEW_LENGTH };

const NOTE_INPUT_KEYS = ['title', 'body', 'tags'] as const;
const STORED_NOTE_KEYS = ['id', 'title', 'body', 'tags', 'createdAt', 'updatedAt'] as const;

/**
 * Validate note limits so misconfigured callers fail fast instead of producing
 * notes that later violate storage validation.
 */
export function validateNoteLimits(
  limits: unknown,
  label = 'note limits',
): NoteLimits {
  const source = requireObject(limits, label);
  requireIntegerInRange(source.maxTitleLength, `${label}.maxTitleLength`, CONFIG_BOUNDS.maxTitleLength);
  requireIntegerInRange(source.maxBodyLength, `${label}.maxBodyLength`, CONFIG_BOUNDS.maxBodyLength);
  requireIntegerInRange(source.maxTagLength, `${label}.maxTagLength`, CONFIG_BOUNDS.maxTagLength);
  requireIntegerInRange(source.maxTags, `${label}.maxTags`, CONFIG_BOUNDS.maxTags);
  return source as unknown as NoteLimits;
}

export function normalizeTag(value: unknown, limits: NoteLimits, label = 'tag'): string {
  const validatedLimits = validateNoteLimits(limits);
  // Trim, NFC-compose and lowercase so canonically equivalent tags dedupe.
  const tag = normalizeTagText(
    requireString(value, label, {
      min: 1,
      max: validatedLimits.maxTagLength,
    }),
  );
  if (/\s/.test(tag)) {
    throw new ValidationError(`${label} must not contain whitespace`, { label, tag });
  }
  return tag;
}

export function normalizeTags(tags: unknown, limits: NoteLimits): string[] {
  const validatedLimits = validateNoteLimits(limits);
  if (tags === undefined) return [];
  if (!Array.isArray(tags)) {
    throw new ValidationError('tags must be an array of strings', { received: describeType(tags) });
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < tags.length; index += 1) {
    const tag = normalizeTag(tags[index], validatedLimits, `tags[${index}]`);
    if (!seen.has(tag)) {
      seen.add(tag);
      normalized.push(tag);
    }
  }
  if (normalized.length > validatedLimits.maxTags) {
    throw new ValidationError(`notes can have at most ${validatedLimits.maxTags} tag(s)`, {
      maxTags: validatedLimits.maxTags,
      received: normalized.length,
    });
  }
  return normalized;
}

function normalizeBody(value: unknown, limits: NoteLimits, label: string): string {
  if (typeof value !== 'string') {
    throw new ValidationError(`${label} must be a string`, { label, received: describeType(value) });
  }
  const body = value.replace(/\r\n?/g, '\n');
  if (body.length > limits.maxBodyLength) {
    throw new ValidationError(`${label} must be at most ${limits.maxBodyLength} characters long`, {
      label,
      max: limits.maxBodyLength,
      actual: body.length,
    });
  }
  return body;
}

/**
 * Validate and normalize user-supplied note fields without assigning identity
 * or timestamps. Throws ValidationError on any invalid field, including
 * unknown keys that likely indicate a typo.
 */
export function normalizeNoteInput(
  input: CreateNoteInput,
  limits: NoteLimits = DEFAULT_NOTE_LIMITS,
): NormalizedNoteInput {
  const source = requireObject(input, 'note input');
  rejectUnknownKeys(source, NOTE_INPUT_KEYS, 'note input');
  const validatedLimits = validateNoteLimits(limits);
  const title = requireString(source.title, 'title', {
    min: 1,
    max: validatedLimits.maxTitleLength,
  });
  const body = normalizeBody(source.body === undefined ? '' : source.body, validatedLimits, 'body');
  const tags = normalizeTags(source.tags, validatedLimits);
  return { title, body, tags };
}

/**
 * Assemble an immutable note from normalized fields, a validated id and a timestamp.
 */
export function buildNote(fields: NormalizedNoteInput, id: string, now: Date): Note {
  const source = requireObject(fields, 'note fields');
  const normalizedId = requireId(id, 'note id');
  const title = requireNonEmptyString(source.title, 'note title', CONFIG_BOUNDS.maxTitleLength);
  const body = requireText(source.body === undefined ? '' : source.body, 'note body', {
    min: 0,
    max: CONFIG_BOUNDS.maxBodyLength.max,
    trim: false,
  });
  const rawTags = source.tags === undefined ? [] : source.tags;
  const tags = requireStringArray(rawTags, 'note tags', { min: 1, trim: false });
  const timestamp = toIsoTimestamp(now);
  return Object.freeze({
    id: normalizedId,
    title,
    body,
    tags: Object.freeze(tags),
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

/**
 * Build a validated, immutable note from untrusted input.
 */
export function createNote(input: CreateNoteInput, options: CreateNoteOptions = {}): Note {
  const opts = requireObject(options, 'note options') as CreateNoteOptions;
  const limits = validateNoteLimits(opts.limits ?? DEFAULT_NOTE_LIMITS);
  const fields = normalizeNoteInput(input, limits);
  const id =
    opts.id === undefined ? createId({ prefix: DEFAULT_ID_PREFIX, length: DEFAULT_ID_LENGTH }) : opts.id;
  return buildNote(fields, id, opts.now ?? new Date());
}

/**
 * Validate a note loaded from storage. Rejects corrupt records instead of
 * silently coercing them.
 */
export function validateNote(value: unknown, limits: NoteLimits = DEFAULT_NOTE_LIMITS): Note {
  const source = requireObject(value, 'stored note');
  const validatedLimits = validateNoteLimits(limits);
  rejectUnknownKeys(source, STORED_NOTE_KEYS, 'stored note');
  const id = requireIdentifier(source.id, 'note.id');
  const title = requireString(source.title, 'note.title', {
    min: 1,
    max: validatedLimits.maxTitleLength,
  });
  const body = normalizeBody(source.body, validatedLimits, 'note.body');
  if (source.tags === undefined) {
    throw new ValidationError('note.tags must be an array', { received: 'undefined' });
  }
  const tags = normalizeTags(source.tags, validatedLimits);
  const createdAt = requireIsoTimestamp(source.createdAt, 'note.createdAt');
  const updatedAt = requireIsoTimestamp(source.updatedAt, 'note.updatedAt');
  if (Date.parse(updatedAt) < Date.parse(createdAt)) {
    throw new ValidationError('note.updatedAt must not be earlier than note.createdAt', {
      createdAt,
      updatedAt,
    });
  }
  return Object.freeze({
    id,
    title,
    body,
    tags: Object.freeze(tags),
    createdAt,
    updatedAt,
  });
}

export function createNoteSummary(note: Note, previewLength: number = DEFAULT_PREVIEW_LENGTH): NoteSummary {
  const source = requireObject(note, 'note') as unknown as Note;
  const length = requireIntegerInRange(previewLength, 'preview length', { min: 1 });
  const body = requireText(source.body, 'note.body', { min: 0, trim: false });
  const collapsed = body.replace(/\s+/g, ' ').trim();
  const preview =
    collapsed.length > length
      ? `${collapsed.slice(0, Math.max(0, length - 1)).trimEnd()}…`
      : collapsed;
  return {
    id: source.id,
    title: source.title,
    tags: [...source.tags],
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    preview,
  };
}

export function matchesQuery(note: Note, query: string): boolean {
  const source = requireObject(note, 'note') as unknown as Note;
  // Unicode-aware matching: both sides are NFC-composed and lowercased so
  // canonically equivalent spellings and non-ASCII case variants match.
  const needle = typeof query === 'string' ? normalizeForSearch(query.trim()) : '';
  if (needle.length === 0) return false;
  const haystack = normalizeForSearch(
    `${source.title}\n${source.body}\n${source.tags.join(' ')}`,
  );
  return haystack.includes(needle);
}
