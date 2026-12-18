import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { UsageError } from '../core/errors.ts';
import type { AppConfig } from '../core/models/config.ts';
import { NotesService } from '../core/notes-service.ts';
import { loadConfig } from '../io/config.ts';
import { FileNoteStore } from '../io/file-store.ts';
import { resolveWithinBase } from '../io/paths.ts';
import type { ParsedInvocation } from './args.ts';
import type { CommandEnvironment } from './commands.ts';

export interface CliEnvironment {
  homeDir?: string;
  cwd?: string;
}

/**
 * Resolve the notes directory: explicit `--data-dir` (relative to `cwd`) or the
 * configured directory below the user's home directory.
 */
export function resolveDataDir(invocation: ParsedInvocation, config: AppConfig, env: CliEnvironment): string {
  const raw = invocation.options.dataDir;
  if (raw !== undefined) {
    if (raw.trim() === '') throw new UsageError('--data-dir requires a non-empty path');
    return resolve(env.cwd ?? process.cwd(), raw);
  }
  return resolve(env.homeDir ?? homedir(), config.storage.directory);
}

/**
 * Composition root for action commands: load configuration, resolve storage
 * paths and wire the file store into the notes service.
 */
export async function createCommandEnvironment(
  invocation: ParsedInvocation,
  env: CliEnvironment,
): Promise<CommandEnvironment> {
  const config = await loadConfig(invocation.options.configFile);
  const dataDir = resolveDataDir(invocation, config, env);
  const storeFile = join(dataDir, config.storage.fileName);
  const store = new FileNoteStore(storeFile, config.notes);
  const service = new NotesService({ store, config });
  return { service, config, storeLocation: storeFile };
}
