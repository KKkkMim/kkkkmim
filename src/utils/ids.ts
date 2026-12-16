import { randomBytes } from 'node:crypto';
import { ValidationError } from '../core/errors.ts';
import { requireInteger, requireString } from './validate.ts';

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;
const PREFIX_PATTERN = /^[A-Za-z0-9]*$/;

/** Length bounds for generated random id suffixes. */
export const MIN_ID_LENGTH = 4;
export const MAX_ID_LENGTH = 64;
/** Length bounds accepted for ids supplied by callers or loaded from storage. */
export const MIN_LOOKUP_ID_LENGTH = 2;
export const MAX_LOOKUP_ID_LENGTH = 64;
/** Maximum length of the optional id prefix (for example `n`). */
export const MAX_PREFIX_LENGTH = 12;
/** Default suffix length used by {@link createId} when none is supplied. */
export const DEFAULT_ID_SUFFIX_LENGTH = 8;

export interface CreateIdOptions {
  prefix?: string;
  length?: number;
  random?: (size: number) => Uint8Array;
}

export interface IdRules {
  min?: number;
  max?: number;
}

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

export function isValidIdPrefix(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_PREFIX_LENGTH && PREFIX_PATTERN.test(value);
}

/**
 * Validate and trim an id issued by a caller or restored from storage.
 */
export function requireId(value: unknown, label = 'id', rules: IdRules = {}): string {
  const id = requireString(value, label, {
    min: rules.min ?? MIN_LOOKUP_ID_LENGTH,
    max: rules.max ?? MAX_LOOKUP_ID_LENGTH,
  });
  if (!isValidId(id)) {
    throw new ValidationError(`${label} may only contain letters, digits, "_" and "-"`, { label, id });
  }
  return id;
}

/**
 * Generate a compact identifier such as `n-a1b2c3d4`.
 * The suffix is drawn from a lowercase alphanumeric alphabet.
 */
export function createId(options: CreateIdOptions = {}): string {
  const prefix = options.prefix ?? '';
  if (!isValidIdPrefix(prefix)) {
    throw new ValidationError(
      `id prefix must contain only letters and digits (max ${MAX_PREFIX_LENGTH} characters)`,
      { prefix },
    );
  }
  const length = requireInteger(options.length ?? DEFAULT_ID_SUFFIX_LENGTH, 'id length', {
    min: MIN_ID_LENGTH,
    max: MAX_ID_LENGTH,
  });
  const random = options.random ?? randomBytes;
  if (typeof random !== 'function') {
    throw new ValidationError('id random source must be a function');
  }
  const bytes = random(length);
  if (!(bytes instanceof Uint8Array) || bytes.length !== length) {
    throw new ValidationError('id random source must return the requested number of bytes', { length });
  }
  let body = '';
  for (let index = 0; index < length; index += 1) {
    body += ID_ALPHABET[bytes[index] % ID_ALPHABET.length];
  }
  return prefix.length > 0 ? `${prefix}-${body}` : body;
}
