import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from '../core/config.ts';
import { mergeConfig, sanitizeConfig } from '../core/config.ts';
import { ConfigError, getErrorCode, getErrorMessage, isAppError } from '../core/errors.ts';
import { createConfigError, errnoError } from './errors.ts';
import type { ReadFileOutcome } from './read.ts';
import { readUtf8FileBounded } from './read.ts';
import type { Result } from './result.ts';
import { tryResult } from './result.ts';
import type { IoGuardOptions, IoRuntimeOptions } from './runtime.ts';
import { normalizeIoOptions } from './runtime.ts';

export const DEFAULT_CONFIG_PATH = fileURLToPath(new URL('../../config/default.json', import.meta.url));

/** Default upper bound for configuration files (256 KiB). */
export const DEFAULT_MAX_CONFIG_BYTES = 256 * 1024;
/** Hard ceiling accepted for `maxBytes` in {@link ConfigLoadOptions}. */
export const MAX_CONFIG_BYTES_LIMIT = 4 * 1024 * 1024;

export interface ConfigLoadOptions extends IoGuardOptions {
  /** Maximum accepted configuration file size in bytes. */
  readonly maxBytes?: number;
}

interface ResolvedConfigLoadOptions extends IoRuntimeOptions {
  readonly maxBytes: number;
}

const CONFIG_OPTION_KEYS = ['maxBytes'] as const;

function normalizeConfigOptions(options: unknown): ResolvedConfigLoadOptions {
  let runtime: IoRuntimeOptions;
  try {
    runtime = normalizeIoOptions(options as IoGuardOptions | undefined, 'configOptions', CONFIG_OPTION_KEYS);
  } catch (error) {
    const detail = getErrorMessage(error);
    throw createConfigError(
      error,
      `Invalid configuration IO options: ${detail}`,
      { operation: 'options', filePath: '<config options>', kind: 'invalid-options' },
      { reason: detail },
    );
  }
  const source = (options ?? {}) as ConfigLoadOptions;
  const maxBytes = source.maxBytes === undefined ? DEFAULT_MAX_CONFIG_BYTES : source.maxBytes;
  if (
    typeof maxBytes !== 'number' ||
    !Number.isInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > MAX_CONFIG_BYTES_LIMIT
  ) {
    throw createConfigError(
      undefined,
      `Invalid configuration IO options: configOptions.maxBytes must be an integer between 1 and ${MAX_CONFIG_BYTES_LIMIT}`,
      { operation: 'options', filePath: '<config options>', kind: 'invalid-options' },
      { received: maxBytes },
    );
  }
  return Object.freeze({ ...runtime, maxBytes });
}

function normalizeConfigPath(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ConfigError('Configuration path must be a non-empty string', {
      received: value,
      reason: 'invalid-path',
    });
  }
  if (value.includes('\0')) {
    throw new ConfigError('Configuration path must not contain null bytes', {
      received: value,
      reason: 'invalid-path',
    });
  }
  if (/[\\/]$/.test(value)) {
    throw new ConfigError('Configuration path must point to a file, not a directory', {
      received: value,
      reason: 'invalid-path',
    });
  }
  return resolve(value);
}

async function readJsonFile(
  filePath: string,
  label: string,
  options: ResolvedConfigLoadOptions,
): Promise<unknown> {
  let outcome: ReadFileOutcome;
  try {
    outcome = await readUtf8FileBounded(filePath, {
      runtime: options,
      maxBytes: options.maxBytes,
      operation: `read ${label} file`,
    });
  } catch (error) {
    const code = getErrorCode(error);
    throw createConfigError(
      error,
      `Unable to read ${label} file at ${filePath}${code === undefined ? '' : ` (${code})`}`,
      { operation: 'read', filePath },
    );
  }
  if (outcome.status === 'missing') {
    const missing = errnoError('ENOENT', `no such file or directory, open '${filePath}'`);
    throw createConfigError(missing, `Unable to read ${label} file at ${filePath} (ENOENT)`, {
      operation: 'read',
      filePath,
    });
  }
  if (outcome.status === 'directory') {
    const directory = errnoError('EISDIR', `illegal operation on a directory, read '${filePath}'`);
    throw createConfigError(directory, `Unable to read ${label} file at ${filePath} (EISDIR)`, {
      operation: 'read',
      filePath,
    });
  }
  if (outcome.status === 'too-large') {
    const tooLarge = errnoError(
      'EFBIG',
      `file size ${outcome.size} exceeds limit of ${outcome.maxBytes} bytes`,
    );
    throw createConfigError(
      tooLarge,
      `Configuration file is too large: ${filePath} (${outcome.size} bytes exceeds limit of ${outcome.maxBytes} bytes)`,
      { operation: 'read', filePath, kind: 'too-large', code: 'EFBIG' },
      { size: outcome.size, maxBytes: outcome.maxBytes },
    );
  }
  try {
    return JSON.parse(outcome.text);
  } catch (error) {
    throw createConfigError(
      error,
      `Configuration file is not valid JSON: ${filePath}`,
      {
        operation: 'parse',
        filePath,
        kind: 'invalid-data',
        hint: 'check the file for syntax errors such as trailing commas',
      },
      { reason: getErrorMessage(error) },
    );
  }
}

function ensureConfigError(error: unknown, fallbackMessage: string, filePath: string): ConfigError {
  if (error instanceof ConfigError) return error;
  if (isAppError(error)) {
    return createConfigError(error, error.message, { operation: 'load', filePath });
  }
  return createConfigError(error, `${fallbackMessage}: ${getErrorMessage(error)}`, {
    operation: 'load',
    filePath,
  });
}

async function loadBundledConfig(options: ResolvedConfigLoadOptions): Promise<AppConfig> {
  const raw = await readJsonFile(DEFAULT_CONFIG_PATH, 'default configuration', options);
  return sanitizeConfig(raw);
}

/**
 * Structured variant of {@link loadDefaultConfig}: returns
 * `{ ok: true, value }` or `{ ok: false, error }` instead of throwing.
 */
export async function loadDefaultConfigResult(
  options?: ConfigLoadOptions,
): Promise<Result<AppConfig, ConfigError>> {
  return tryResult(
    async () => {
      const resolved = normalizeConfigOptions(options);
      return loadBundledConfig(resolved);
    },
    (error) => ensureConfigError(error, 'Failed to load default configuration', DEFAULT_CONFIG_PATH),
  );
}

/**
 * Load the bundled default configuration, validating it through the same
 * schema used for user overrides.
 */
export async function loadDefaultConfig(options?: ConfigLoadOptions): Promise<AppConfig> {
  const result = await loadDefaultConfigResult(options);
  if (result.ok) return result.value;
  throw result.error;
}

/**
 * Structured variant of {@link loadConfig}: loads the bundled defaults,
 * optionally merges a partial user configuration file and returns a frozen,
 * fully validated snapshot as a {@link Result}.
 */
export async function loadConfigResult(
  overridesPath?: string,
  options?: ConfigLoadOptions,
): Promise<Result<AppConfig, ConfigError>> {
  const fallbackPath = typeof overridesPath === 'string' ? overridesPath : DEFAULT_CONFIG_PATH;
  return tryResult(
    async () => {
      const resolved = normalizeConfigOptions(options);
      const base = await loadBundledConfig(resolved);
      if (overridesPath === undefined) return base;
      const path = normalizeConfigPath(overridesPath);
      const overrides = await readJsonFile(path, 'configuration', resolved);
      return sanitizeConfig(mergeConfig(base, overrides));
    },
    (error) => ensureConfigError(error, 'Failed to load configuration', fallbackPath),
  );
}

/**
 * Load the bundled default configuration and, when provided, merge a partial
 * user configuration file over it.
 */
export async function loadConfig(overridesPath?: string): Promise<AppConfig> {
  const base = await loadDefaultConfig();
  if (overridesPath === undefined) return base;
  if (typeof overridesPath !== 'string' || overridesPath.trim() === '') {
    throw new ConfigError('Configuration path must be a non-empty string', { received: overridesPath });
  }
  const overrides = await readJsonFile(overridesPath, 'configuration');
  return sanitizeConfig(mergeConfig(base, overrides));
}
