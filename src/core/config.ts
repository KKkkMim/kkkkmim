import { ConfigError } from './errors.ts';
import type { DateDisplayFormat } from '../utils/dates.ts';
import { isDateDisplayFormat } from '../utils/dates.ts';
import { describeType, isPlainObject } from '../utils/validate.ts';

export interface StorageConfig {
  fileName: string;
  directory: string;
}

export interface NotesConfig {
  maxTitleLength: number;
  maxBodyLength: number;
  maxTagLength: number;
  maxTags: number;
  defaultListLimit: number;
  maxListLimit: number;
  idPrefix: string;
  idLength: number;
}

export interface OutputConfig {
  dateFormat: DateDisplayFormat;
  prettyJson: boolean;
}

export interface AppConfig {
  version: number;
  storage: StorageConfig;
  notes: NotesConfig;
  output: OutputConfig;
}

export const CONFIG_VERSION = 1;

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

function fail(path: string, message: string, details: Record<string, unknown> = {}): never {
  throw new ConfigError(`Invalid configuration at ${path}: ${message}`, { path, ...details });
}

function asObject(value: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(value)) fail(path, `expected an object, received ${describeType(value)}`);
  return value;
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) fail(path, `unknown key(s): ${unknown.join(', ')}`, { unknown });
}

interface ConfigStringOptions {
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
  patternHint?: string;
}

function readString(
  source: Record<string, unknown>,
  key: string,
  path: string,
  options: ConfigStringOptions = {},
): string {
  const value = source[key];
  const fullPath = `${path}.${key}`;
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
  options: { min: number; max: number },
): number {
  const value = source[key];
  const fullPath = `${path}.${key}`;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail(fullPath, `expected an integer, received ${describeType(value)}`, { received: value });
  }
  if (value < options.min || value > options.max) {
    fail(fullPath, `must be between ${options.min} and ${options.max}`, { received: value });
  }
  return value;
}

function readBoolean(source: Record<string, unknown>, key: string, path: string): boolean {
  const value = source[key];
  if (typeof value !== 'boolean') {
    fail(`${path}.${key}`, `expected a boolean, received ${describeType(value)}`);
  }
  return value;
}

function isPlainFileName(value: string): boolean {
  return (
    value.length > 0 &&
    value !== '.' &&
    value !== '..' &&
    !/[\\/]/.test(value) &&
    !value.includes('\0')
  );
}

function isSafeRelativePath(value: string): boolean {
  if (value.trim() === '' || value.includes('\0')) return false;
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/.test(value)) return false;
  const segments = value.split(/[\\/]+/).filter((segment) => segment.length > 0);
  if (segments.length === 0) return false;
  return segments.every((segment) => segment !== '.' && segment !== '..');
}

export function validateConfig(value: unknown): AppConfig {
  const root = asObject(value, 'config');
  rejectUnknownKeys(root, ROOT_KEYS, 'config');
  if (root.version !== CONFIG_VERSION) {
    fail('config.version', `must be ${CONFIG_VERSION}`, { received: root.version });
  }

  const storageRaw = asObject(root.storage, 'config.storage');
  rejectUnknownKeys(storageRaw, SECTION_KEYS.storage, 'config.storage');
  const fileName = readString(storageRaw, 'fileName', 'config.storage', { maxLength: 128 });
  if (!isPlainFileName(fileName)) {
    fail('config.storage.fileName', 'must be a plain file name without path separators', { received: fileName });
  }
  const directory = readString(storageRaw, 'directory', 'config.storage', { maxLength: 260 });
  if (!isSafeRelativePath(directory)) {
    fail('config.storage.directory', 'must be a safe relative directory path', { received: directory });
  }

  const notesRaw = asObject(root.notes, 'config.notes');
  rejectUnknownKeys(notesRaw, SECTION_KEYS.notes, 'config.notes');
  const maxListLimit = readInteger(notesRaw, 'maxListLimit', 'config.notes', { min: 1, max: 1000 });
  const defaultListLimit = readInteger(notesRaw, 'defaultListLimit', 'config.notes', {
    min: 1,
    max: maxListLimit,
  });
  const maxTitleLength = readInteger(notesRaw, 'maxTitleLength', 'config.notes', { min: 1, max: 1000 });
  const maxBodyLength = readInteger(notesRaw, 'maxBodyLength', 'config.notes', { min: 1, max: 100000 });
  const maxTagLength = readInteger(notesRaw, 'maxTagLength', 'config.notes', { min: 1, max: 100 });
  const maxTags = readInteger(notesRaw, 'maxTags', 'config.notes', { min: 0, max: 100 });
  const idPrefix = readString(notesRaw, 'idPrefix', 'config.notes', {
    minLength: 0,
    maxLength: 12,
    pattern: /^[A-Za-z0-9]*$/,
    patternHint: 'must contain only letters and digits',
  });
  const idLength = readInteger(notesRaw, 'idLength', 'config.notes', { min: 4, max: 64 });

  const outputRaw = asObject(root.output, 'config.output');
  rejectUnknownKeys(outputRaw, SECTION_KEYS.output, 'config.output');
  const dateFormat = outputRaw.dateFormat;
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
