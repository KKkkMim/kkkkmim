import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from '../core/config.ts';
import { mergeConfig, sanitizeConfig } from '../core/config.ts';
import { ConfigError } from '../core/errors.ts';
import { getErrorCode, getErrorMessage } from '../utils/errors.ts';

export const DEFAULT_CONFIG_PATH = fileURLToPath(new URL('../../config/default.json', import.meta.url));

async function readJsonFile(filePath: string, label: string): Promise<unknown> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    const code = getErrorCode(error);
    throw new ConfigError(
      `Unable to read ${label} file at ${filePath}${code === undefined ? '' : ` (${code})`}`,
      { filePath, code },
    );
  }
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
