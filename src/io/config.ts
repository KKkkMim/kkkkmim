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
    return JSON.parse(raw);
  } catch (error) {
    throw new ConfigError(`Configuration file is not valid JSON: ${filePath}`, {
      filePath,
      reason: getErrorMessage(error),
    });
  }
}

export async function loadDefaultConfig(): Promise<AppConfig> {
  const raw = await readJsonFile(DEFAULT_CONFIG_PATH, 'default configuration');
  return sanitizeConfig(raw);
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
