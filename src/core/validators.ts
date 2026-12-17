import { ValidationError } from './errors.ts';
import {
  MAX_LOOKUP_ID_LENGTH,
  MAX_PREFIX_LENGTH,
  isValidIdPrefix,
  requireId,
} from '../utils/ids.ts';
import {
  assertPlainObject,
  describeType,
  isPlainObject,
  requireBoolean,
  requireInteger,
  requireString,
  requireStringArray,
  type IntegerRules,
  type StringRules,
} from '../utils/validate.ts';

export {
  assertPlainObject,
  describeType,
  isPlainObject,
  requireBoolean,
  requireInteger,
  requireString,
  requireStringArray,
};
export type { IntegerRules, StringRules } from '../utils/validate.ts';
export type { IdRules } from '../utils/ids.ts';
export { requireId };

/** Rules for array length guards. */
export interface ArrayRules {
  readonly minLength?: number;
  readonly maxLength?: number;
}

/** Options accepted when validating an id prefix such as `n`. */
export interface PrefixRules {
  readonly allowEmpty?: boolean;
  readonly maxLength?: number;
}

/** Keys that would pollute object prototypes when merged from untrusted input. */
export const DANGEROUS_KEYS: readonly string[] = Object.freeze(['__proto__', 'constructor', 'prototype']);

const DEFAULT_MAX_LENGTH = Number.MAX_SAFE_INTEGER;

function assertBounds(label: string, min: number, max: number): void {
  if (!Number.isInteger(min) || min < 0) {
    throw new ValidationError(`invalid minimum length for ${label}`, { label, min });
  }
  if (!Number.isInteger(max) || max < min) {
    throw new ValidationError(`invalid maximum length for ${label}`, { label, min, max });
  }
}

/**
 * Require a plain object; rejects `null`, arrays and primitives with a
 * message identifying the offending value.
 */
export function requireObject(value: unknown, label: string): Record<string, unknown> {
  return assertPlainObject(value, label);
}

/**
 * Fail fast when a required value is missing (`null` or `undefined`).
 * Empty strings remain the responsibility of string helpers so callers get a
 * precise "must not be empty" message.
 */
export function requirePresent<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new ValidationError(`${label} is required`, { label, received: describeType(value) });
  }
  return value;
}

/**
 * Validate a string with explicit length bounds. Unlike {@link requireString},
 * bounds are checked for sanity so a bad rule configuration fails loudly
 * instead of silently accepting everything.
 */
export function requireBoundedString(value: unknown, label: string, rules: StringRules = {}): string {
  const min = rules.min ?? 1;
  const max = rules.max ?? DEFAULT_MAX_LENGTH;
  assertBounds(label, min, max);
  return requireString(value, label, { ...rules, min, max });
}

/** Require a non-empty string (after trimming unless `trim: false`). */
export function requireNonEmptyString(value: unknown, label: string, rules: StringRules = {}): string {
  return requireBoundedString(value, label, { ...rules, min: Math.max(1, rules.min ?? 1) });
}

/** Require a string that may be empty, such as a note body. */
export function requireText(value: unknown, label: string, rules: StringRules = {}): string {
  return requireBoundedString(value, label, { ...rules, min: rules.min ?? 0 });
}

/** Require a string to be one of the supplied literal values. */
export function requireChoice<T extends string>(
  value: unknown,
  label: string,
  allowed: readonly T[],
): T {
  if (typeof value !== 'string') {
    throw new ValidationError(`${label} must be a string`, { label, received: describeType(value) });
  }
  if (!(allowed as readonly string[]).includes(value)) {
    throw new ValidationError(`${label} must be one of: ${allowed.join(', ')}`, {
      label,
      allowed: [...allowed],
      received: value,
    });
  }
  return value as T;
}

/** Require an integer within inclusive bounds. */
export function requireIntegerInRange(
  value: unknown,
  label: string,
  rules: IntegerRules = {},
): number {
  const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = rules;
  if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
    throw new ValidationError(`invalid integer bounds for ${label}`, { label, min, max });
  }
  return requireInteger(value, label, { min, max });
}

/**
 * Resolve an optional list/search limit: missing values use the supplied
 * default, present values must be integers in `[1, max]`.
 */
export function requireLimit(
  value: unknown,
  label: string,
  options: { readonly defaultValue: number; readonly max: number },
): number {
  if (value === undefined) return options.defaultValue;
  return requireIntegerInRange(value, label, { min: 1, max: options.max });
}

/** Require a callable value (for injected clocks, id generators and the like). */
export function requireFunction<T extends (...args: never[]) => unknown>(
  value: unknown,
  label: string,
): T {
  if (typeof value !== 'function') {
    throw new ValidationError(`${label} must be a function`, { label, received: describeType(value) });
  }
  return value as T;
}

/** Require an array, optionally enforcing item-count bounds. */
export function requireArray<T = unknown>(
  value: unknown,
  label: string,
  rules: ArrayRules = {},
): readonly T[] {
  if (!Array.isArray(value)) {
    throw new ValidationError(`${label} must be an array`, { label, received: describeType(value) });
  }
  const minLength = rules.minLength ?? 0;
  const maxLength = rules.maxLength ?? DEFAULT_MAX_LENGTH;
  assertBounds(label, minLength, maxLength);
  if (value.length < minLength) {
    throw new ValidationError(`${label} must contain at least ${minLength} item(s)`, {
      label,
      minLength,
      actual: value.length,
    });
  }
  if (value.length > maxLength) {
    throw new ValidationError(`${label} must contain at most ${maxLength} item(s)`, {
      label,
      maxLength,
      actual: value.length,
    });
  }
  return value as readonly T[];
}

/**
 * Validate an identifier (note id, lookup prefix) and return its trimmed form.
 */
export function requireIdentifier(
  value: unknown,
  label = 'id',
  rules: { min?: number; max?: number } = {},
): string {
  return requireId(value, label, {
    min: rules.min,
    max: rules.max ?? MAX_LOOKUP_ID_LENGTH,
  });
}

/** Require a configuration-style id prefix (letters and digits only). */
export function requirePrefix(value: unknown, label = 'id prefix', rules: PrefixRules = {}): string {
  if (typeof value !== 'string') {
    throw new ValidationError(`${label} must be a string`, { label, received: describeType(value) });
  }
  const maxLength = rules.maxLength ?? MAX_PREFIX_LENGTH;
  if (value.length > maxLength) {
    throw new ValidationError(`${label} must be at most ${maxLength} characters long`, {
      label,
      maxLength,
      actual: value.length,
    });
  }
  if (rules.allowEmpty === false && value.length === 0) {
    throw new ValidationError(`${label} must not be empty`, { label });
  }
  if (!isValidIdPrefix(value)) {
    throw new ValidationError(`${label} may only contain letters and digits`, { label, prefix: value });
  }
  return value;
}

/** Return keys of `value` that are not part of `allowed` (including dangerous keys). */
export function findUnknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): string[] {
  const keys = new Set<string>(Object.keys(value));
  for (const dangerous of DANGEROUS_KEYS) {
    if (Object.prototype.hasOwnProperty.call(value, dangerous)) keys.add(dangerous);
  }
  return [...keys].filter((key) => !allowed.includes(key));
}

/** Throw a ValidationError when `value` contains keys outside `allowed`. */
export function rejectUnknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  const unknown = findUnknownKeys(value, allowed);
  if (unknown.length > 0) {
    throw new ValidationError(`${label} has unknown key(s): ${unknown.join(', ')}`, {
      label,
      unknown,
    });
  }
}

/** Return true when `value` has `key` as an own property with a defined value. */
export function hasDefinedKey(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined;
}
