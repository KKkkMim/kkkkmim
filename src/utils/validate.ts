import { ValidationError } from '../core/errors.ts';

export interface StringRules {
  min?: number;
  max?: number;
  trim?: boolean;
}

export interface IntegerRules {
  min?: number;
  max?: number;
}

export interface StringArrayRules extends StringRules {
  minItems?: number;
  maxItems?: number;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  return typeof value;
}

export function assertPlainObject(value: unknown, label: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new ValidationError(`${label} must be an object`, { label, received: describeType(value) });
  }
  return value;
}

export function requireString(value: unknown, label: string, rules: StringRules = {}): string {
  if (typeof value !== 'string') {
    throw new ValidationError(`${label} must be a string`, { label, received: describeType(value) });
  }
  const { min = 1, max = Number.MAX_SAFE_INTEGER, trim = true } = rules;
  const normalized = trim ? value.trim() : value;
  if (normalized.length < min) {
    const message =
      min === 1 ? `${label} must not be empty` : `${label} must be at least ${min} characters long`;
    throw new ValidationError(message, { label, min, actual: normalized.length });
  }
  if (normalized.length > max) {
    throw new ValidationError(`${label} must be at most ${max} characters long`, {
      label,
      max,
      actual: normalized.length,
    });
  }
  return normalized;
}

export function requireInteger(value: unknown, label: string, rules: IntegerRules = {}): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new ValidationError(`${label} must be an integer`, {
      label,
      received: typeof value === 'number' ? value : describeType(value),
    });
  }
  const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = rules;
  if (value < min || value > max) {
    throw new ValidationError(`${label} must be between ${min} and ${max}`, {
      label,
      min,
      max,
      received: value,
    });
  }
  return value;
}

export function toInteger(input: string | number, label: string, rules: IntegerRules = {}): number {
  let candidate: number;
  if (typeof input === 'number') {
    candidate = input;
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!/^[+-]?\d+$/.test(trimmed)) {
      throw new ValidationError(`${label} must be an integer`, { label, received: input });
    }
    candidate = Number(trimmed);
  } else {
    throw new ValidationError(`${label} must be an integer`, { label, received: describeType(input) });
  }
  return requireInteger(candidate, label, rules);
}

export function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ValidationError(`${label} must be a boolean`, { label, received: describeType(value) });
  }
  return value;
}

export function requireStringArray(value: unknown, label: string, rules: StringRules = {}): string[] {
  if (!Array.isArray(value)) {
    throw new ValidationError(`${label} must be an array`, { label, received: describeType(value) });
  }
  return value.map((item, index) => requireString(item, `${label}[${index}]`, rules));
}
