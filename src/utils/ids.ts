import { randomBytes } from 'node:crypto';
import { ValidationError } from '../core/errors.ts';
import { requireInteger, requireString } from './validate.ts';

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;
const PREFIX_PATTERN = /^[A-Za-z0-9]*$/;
const MAX_PREFIX_LENGTH = 12;

export interface CreateIdOptions {
  prefix?: string;
  length?: number;
  random?: (size: number) => Uint8Array;
}

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

/**
 * Generate a compact identifier such as `n-a1b2c3d4`.
 * The suffix is drawn from a lowercase alphanumeric alphabet.
 */
export function createId(options: CreateIdOptions = {}): string {
  const prefix = options.prefix ?? '';
  if (typeof prefix !== 'string' || !PREFIX_PATTERN.test(prefix) || prefix.length > MAX_PREFIX_LENGTH) {
    throw new ValidationError(
      `id prefix must contain only letters and digits (max ${MAX_PREFIX_LENGTH} characters)`,
      { prefix },
    );
  }
  const length = requireInteger(options.length ?? 8, 'id length', { min: 4, max: 64 });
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
