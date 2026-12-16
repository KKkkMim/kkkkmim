import { ValidationError } from './errors.ts';
import { createId, isValidId } from '../utils/ids.ts';
import { isValidIsoTimestamp, toIsoTimestamp } from '../utils/dates.ts';
import { assertPlainObject, describeType, requireString } from '../utils/validate.ts';

export interface Note {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly tags: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface NoteLimits {
  readonly maxTitleLength: number;
  readonly maxBodyLength: number;
  readonly maxTagLength: number;
  readonly maxTags: number;
}

export const DEFAULT_NOTE_LIMITS: NoteLimits = Object.freeze({
  maxTitleLength: 120,
  maxBodyLength: 5000,
  maxTagLength: 32,
  maxTags: 10,
});

export const DEFAULT_PREVIEW_LENGTH = 80;

export interface CreateNoteInput {
  title: string;
  body?: string;
  tags?: readonly string[];
}

export interface CreateNoteOptions {
  id?: string;
  now?: Date;
  limits?: NoteLimits;
}

export interface NoteSummary {
  readonly id: string;
  readonly title: string;
  readonly tags: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly preview: string;
}

export function normalizeTag(value: unknown, limits: NoteLimits, label = 'tag'): string {
  const tag = requireString(value, label, { min: 1, max: limits.maxTagLength }).toLowerCase();
  if (/\s/.test(tag)) {
    throw new ValidationError(`${label} must not contain whitespace`, { label, tag });
  }
  return tag;
}

export function normalizeTags(tags: unknown, limits: NoteLimits): string[] {
  if (tags === undefined) return [];
  if (!Array.isArray(tags)) {
    throw new ValidationError('tags must be an array of strings', { received: describeType(tags) });
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < tags.length; index += 1) {
    const rawTag = tags[index];
    if (typeof rawTag !== 'string') {
      throw new ValidationError(`tags[${index}] must be a string`, { index, received: describeType(rawTag) });
    }
    const tag = normalizeTag(rawTag, limits, `tags[${index}]`);
    if (!seen.has(tag)) {
      seen.add(tag);
      normalized.push(tag);
    }
  }
  if (normalized.length > limits.maxTags) {
    throw new ValidationError(`notes can have at most ${limits.maxTags} tag(s)`, {
      maxTags: limits.maxTags,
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

function normalizeId(value: unknown, label: string): string {
  const id = requireString(value, label, { min: 2, max: 64 });
  if (!isValidId(id)) {
    throw new ValidationError(`${label} may only contain letters, digits, "_" and "-"`, { label, id });
  }
  return id;
}

export interface NormalizedNoteInput {
  readonly title: string;
  readonly body: string;
  readonly tags: readonly string[];
}

/**
 * Validate and normalize user-supplied note fields without assigning identity
 * or timestamps. Throws ValidationError on any invalid field.
 */
export function normalizeNoteInput(
  input: CreateNoteInput,
  limits: NoteLimits = DEFAULT_NOTE_LIMITS,
): NormalizedNoteInput {
  const source = assertPlainObject(input, 'note input');
  const title = requireString(source.title, 'title', { min: 1, max: limits.maxTitleLength });
  const body = normalizeBody(source.body === undefined ? '' : source.body, limits, 'body');
  const tags = normalizeTags(source.tags, limits);
  return { title, body, tags };
}

/**
 * Assemble an immutable note from normalized fields, a validated id and a timestamp.
 */
export function buildNote(fields: NormalizedNoteInput, id: string, now: Date): Note {
  const normalizedId = normalizeId(id, 'note id');
  const timestamp = toIsoTimestamp(now);
  return Object.freeze({
    id: normalizedId,
    title: fields.title,
    body: fields.body,
    tags: Object.freeze([...fields.tags]),
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

/**
 * Build a validated, immutable note from untrusted input.
 */
export function createNote(input: CreateNoteInput, options: CreateNoteOptions = {}): Note {
  const limits = options.limits ?? DEFAULT_NOTE_LIMITS;
  const fields = normalizeNoteInput(input, limits);
  const id = options.id === undefined ? createId({ prefix: 'n', length: 8 }) : options.id;
  return buildNote(fields, id, options.now ?? new Date());
}

/**
 * Validate a note loaded from storage. Rejects corrupt records instead of
 * silently coercing them.
 */
export function validateNote(value: unknown, limits: NoteLimits = DEFAULT_NOTE_LIMITS): Note {
  const source = assertPlainObject(value, 'stored note');
  const id = normalizeId(source.id, 'note.id');
  const title = requireString(source.title, 'note.title', { min: 1, max: limits.maxTitleLength });
  const body = normalizeBody(source.body, limits, 'note.body');
  if (source.tags === undefined) {
    throw new ValidationError('note.tags must be an array', { received: 'undefined' });
  }
  const tags = normalizeTags(source.tags, limits);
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

function requireIsoTimestamp(value: unknown, label: string): string {
  if (!isValidIsoTimestamp(value)) {
    throw new ValidationError(`${label} must be an ISO-8601 UTC timestamp`, {
      label,
      received: describeType(value),
    });
  }
  return value;
}

export function createNoteSummary(note: Note, previewLength: number = DEFAULT_PREVIEW_LENGTH): NoteSummary {
  const collapsed = note.body.replace(/\s+/g, ' ').trim();
  const preview =
    collapsed.length > previewLength
      ? `${collapsed.slice(0, Math.max(0, previewLength - 1)).trimEnd()}…`
      : collapsed;
  return {
    id: note.id,
    title: note.title,
    tags: [...note.tags],
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    preview,
  };
}

export function matchesQuery(note: Note, query: string): boolean {
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (needle.length === 0) return false;
  const haystack = `${note.title}\n${note.body}\n${note.tags.join(' ')}`.toLowerCase();
  return haystack.includes(needle);
}
