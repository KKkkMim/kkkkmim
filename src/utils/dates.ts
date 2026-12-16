import { ValidationError } from '../core/errors.ts';
import { describeType } from './validate.ts';

const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export type DateDisplayFormat = 'iso' | 'date' | 'datetime';

export const DATE_DISPLAY_FORMATS: readonly DateDisplayFormat[] = ['iso', 'date', 'datetime'];

export function isDateDisplayFormat(value: unknown): value is DateDisplayFormat {
  return typeof value === 'string' && (DATE_DISPLAY_FORMATS as readonly string[]).includes(value);
}

export function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_TIMESTAMP_PATTERN.test(value)) return false;
  return Number.isFinite(Date.parse(value));
}

/**
 * Require an ISO-8601 UTC timestamp string, throwing a ValidationError otherwise.
 */
export function requireIsoTimestamp(value: unknown, label = 'timestamp'): string {
  if (!isValidIsoTimestamp(value)) {
    throw new ValidationError(`${label} must be an ISO-8601 UTC timestamp`, {
      label,
      received: describeType(value),
    });
  }
  return value;
}

export function toIsoTimestamp(date: Date = new Date()): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new ValidationError('Cannot format an invalid date');
  }
  return date.toISOString();
}

export function formatDate(timestamp: string, format: DateDisplayFormat = 'iso'): string {
  if (!isValidIsoTimestamp(timestamp)) {
    throw new ValidationError('timestamp must be an ISO-8601 UTC string', { received: timestamp });
  }
  if (format === 'iso') return timestamp;
  if (format === 'date') return timestamp.slice(0, 10);
  return `${timestamp.slice(0, 10)} ${timestamp.slice(11, 19)} UTC`;
}
