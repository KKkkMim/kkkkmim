import { ConfigError } from './errors.ts';
import type { AppConfig } from './models/config.ts';
import { CONFIG_BOUNDS, CONFIG_VERSION } from './constants.ts';
import { findUnknownKeys } from './validators.ts';
import { isDateDisplayFormat } from '../utils/dates.ts';
import { isValidIdPrefix } from '../utils/ids.ts';
import { isPlainFileName, isSafeRelativePath } from '../utils/paths.ts';
import { describeType, isPlainObject } from '../utils/validate.ts';

export type {
  AppConfig,
  NotesConfig,
  OutputConfig,
  StorageConfig,
} from './models/config.ts';
export { CONFIG_VERSION };

const ROOT_KEYS = ['version', 'storage', 'notes', 'output'] as const;
const SECTION_KEYS: Record<'storage' | 'notes' | 'output', readonly string[]> = {
  storage: ['fileName', 'directory'],
  notes: [
    'maxTitleLength',
    'maxBodyLength',
    'maxTagLength',
    'maxTags',
    'defaultListLimit',
    'maxListLimit',
    'idPrefix',
    'idLength',
  ],
  output: ['dateFormat', 'prettyJson'],
};

const MISSING_MESSAGE = 'is required (missing value)';

function fail(path: string, message: string, details: Record<string, unknown> = {}): never {
  throw new ConfigError(`Invalid configuration at ${path}: ${message}`, { path, ...details });
}

function asObject(value: unknown, path: string): Record<string, unknown> {
  if (value === undefined) fail(path, MISSING_MESSAGE, { received: 'undefined' });
  if (!isPlainObject(value)) fail(path, `expected an object, received ${describeType(value)}`);
  return value;
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  const unknown = findUnknownKeys(value, allowed);
  if (unknown.length > 0) fail(path, `unknown key(s): ${unknown.join(', ')}`, { unknown });
}

interface ConfigStringOptions {
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
  patternHint?: string;
}

interface ConfigIntegerOptions {
  readonly min: number;
  readonly max: number;
}

function readString(
  source: Record<string, unknown>,
  key: string,
  path: string,
  options: ConfigStringOptions = {},
): string {
  const value = source[key];
  const fullPath = `${path}.${key}`;
  if (value === undefined) fail(fullPath, MISSING_MESSAGE, { received: 'undefined' });
  if (typeof value !== 'string') fail(fullPath, `expected a string, received ${describeType(value)}`);
  const normalized = value.trim();
  const minLength = options.minLength ?? 1;
  const maxLength = options.maxLength ?? Number.MAX_SAFE_INTEGER;
  if (normalized.length < minLength) {
    fail(fullPath, `must be at least ${minLength} character(s) long`, { actual: normalized.length });
  }
  if (normalized.length > maxLength) {
    fail(fullPath, `must be at most ${maxLength} character(s) long`, { actual: normalized.length });
  }
  if (options.pattern !== undefined && !options.pattern.test(normalized)) {
    fail(fullPath, options.patternHint ?? 'has an invalid format', { received: normalized });
  }
  return normalized;
}

function readInteger(
  source: Record<string, unknown>,
  key: string,
  path: string,
  options: ConfigIntegerOptions,
): number {
  const value = source[key];
  const fullPath = `${path}.${key}`;
  if (value === undefined) fail(fullPath, MISSING_MESSAGE, { received: 'undefined' });
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail(fullPath, `expected an integer, received ${describeType(value)}`, { received: value });
  }
  if (!Number.isSafeInteger(value)) {
    fail(fullPath, 'must be a safe integer', { received: value });
  }
  if (value < options.min || value > options.max) {
    fail(fullPath, `must be between ${options.min} and ${options.max}`, { received: value });
  }
  return value;
}

function readBoolean(source: Record<string, unknown>, key: string, path: string): boolean {
  const value = source[key];
  const fullPath = `${path}.${key}`;
  if (value === undefined) fail(fullPath, MISSING_MESSAGE, { received: 'undefined' });
  if (typeof value !== 'boolean') {
    fail(fullPath, `expected a boolean, received ${describeType(value)}`);
  }
  return value;
}

/**
 * Validate an untrusted configuration document and return a normalized
 * {@link AppConfig}. Throws {@link ConfigError} with the failing path and
 * actionable detail on the first malformed value.
 */
export function validateConfig(value: unknown): AppConfig {
  const root = asObject(value, 'config');
  rejectUnknownKeys(root, ROOT_KEYS, 'config');
  if (root.version === undefined) {
    fail('config.version', MISSING_MESSAGE, { received: 'undefined' });
  }
  if (root.version !== CONFIG_VERSION) {
    fail('config.version', `must be ${CONFIG_VERSION}`, { received: root.version });
  }

  const storageRaw = asObject(root.storage, 'config.storage');
  rejectUnknownKeys(storageRaw, SECTION_KEYS.storage, 'config.storage');
  const fileName = readString(storageRaw, 'fileName', 'config.storage', {
    minLength: CONFIG_BOUNDS.fileNameLength.min,
    maxLength: CONFIG_BOUNDS.fileNameLength.max,
  });
  if (!isPlainFileName(fileName)) {
    fail('config.storage.fileName', 'must be a plain file name without path separators', { received: fileName });
  }
  const directory = readString(storageRaw, 'directory', 'config.storage', {
    minLength: CONFIG_BOUNDS.directoryLength.min,
    maxLength: CONFIG_BOUNDS.directoryLength.max,
  });
  if (!isSafeRelativePath(directory)) {
    fail('config.storage.directory', 'must be a safe relative directory path', { received: directory });
  }

  const notesRaw = asObject(root.notes, 'config.notes');
  rejectUnknownKeys(notesRaw, SECTION_KEYS.notes, 'config.notes');
  const maxListLimit = readInteger(notesRaw, 'maxListLimit', 'config.notes', CONFIG_BOUNDS.maxListLimit);
  const defaultListLimit = readInteger(notesRaw, 'defaultListLimit', 'config.notes', {
    min: 1,
    max: maxListLimit,
  });
  const maxTitleLength = readInteger(notesRaw, 'maxTitleLength', 'config.notes', CONFIG_BOUNDS.maxTitleLength);
  const maxBodyLength = readInteger(notesRaw, 'maxBodyLength', 'config.notes', CONFIG_BOUNDS.maxBodyLength);
  const maxTagLength = readInteger(notesRaw, 'maxTagLength', 'config.notes', CONFIG_BOUNDS.maxTagLength);
  const maxTags = readInteger(notesRaw, 'maxTags', 'config.notes', CONFIG_BOUNDS.maxTags);
  const idPrefix = readString(notesRaw, 'idPrefix', 'config.notes', {
    minLength: CONFIG_BOUNDS.idPrefixLength.min,
    maxLength: CONFIG_BOUNDS.idPrefixLength.max,
  });
  if (!isValidIdPrefix(idPrefix)) {
    fail('config.notes.idPrefix', 'must contain only letters and digits', { received: idPrefix });
  }
  const idLength = readInteger(notesRaw, 'idLength', 'config.notes', CONFIG_BOUNDS.idLength);

  const outputRaw = asObject(root.output, 'config.output');
  rejectUnknownKeys(outputRaw, SECTION_KEYS.output, 'config.output');
  const dateFormat = outputRaw.dateFormat;
  if (dateFormat === undefined) {
    fail('config.output.dateFormat', MISSING_MESSAGE, { received: 'undefined' });
  }
  if (!isDateDisplayFormat(dateFormat)) {
    fail('config.output.dateFormat', 'must be one of: iso, date, datetime', { received: dateFormat });
  }
  const prettyJson = readBoolean(outputRaw, 'prettyJson', 'config.output');

  return {
    version: CONFIG_VERSION,
    storage: { fileName, directory },
    notes: {
      maxTitleLength,
      maxBodyLength,
      maxTagLength,
      maxTags,
      defaultListLimit,
      maxListLimit,
      idPrefix,
      idLength,
    },
    output: { dateFormat, prettyJson },
  };
}

/**
 * Recursively freeze a resolved configuration so later code cannot mutate
 * shared settings by accident.
 */
export function freezeConfig(config: AppConfig): AppConfig {
  Object.freeze(config.storage);
  Object.freeze(config.notes);
  Object.freeze(config.output);
  return Object.freeze(config);
}

/**
 * Validate, normalize and deep-freeze an untrusted configuration document.
 * Use this at IO boundaries so downstream code always receives an immutable
 * snapshot with every key guaranteed to be present and in range.
 */
export function sanitizeConfig(value: unknown): AppConfig {
  return freezeConfig(validateConfig(value));
}

/**
 * Deep-merge a partial user configuration over an already resolved base config
 * and validate the result. Unknown keys are rejected to catch typos early.
 */
export function mergeConfig(base: AppConfig, overrides: unknown): AppConfig {
  const patch = asObject(overrides, 'config');
  rejectUnknownKeys(patch, ROOT_KEYS, 'config');
  const merged: Record<string, unknown> = {
    version: patch.version === undefined ? base.version : patch.version,
    storage: { ...base.storage },
    notes: { ...base.notes },
    output: { ...base.output },
  };
  for (const section of ['storage', 'notes', 'output'] as const) {
    const sectionPatch = patch[section];
    if (sectionPatch === undefined) continue;
    const objectPatch = asObject(sectionPatch, `config.${section}`);
    rejectUnknownKeys(objectPatch, SECTION_KEYS[section], `config.${section}`);
    merged[section] = { ...base[section], ...objectPatch };
  }
  return validateConfig(merged);
}
