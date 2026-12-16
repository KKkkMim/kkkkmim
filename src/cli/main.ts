import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { AppError, UsageError } from '../core/errors.ts';
import type { AppConfig } from '../core/config.ts';
import { NotesService } from '../core/notes-service.ts';
import { loadConfig } from '../io/config.ts';
import { FileNoteStore } from '../io/file-store.ts';
import type { CommandName, ParsedInvocation } from './args.ts';
import { parseArgs, resolveCommandName } from './args.ts';
import { executeCommand } from './commands.ts';
import { formatHelp } from './help.ts';
import { createProcessIo } from './io.ts';
import type { CliIo } from './io.ts';
import { APP_NAME, APP_VERSION } from './version.ts';

export interface MainEnvironment {
  homeDir?: string;
  cwd?: string;
}

function hasPayloadOptions(invocation: ParsedInvocation): boolean {
  const { options } = invocation;
  return (
    options.title !== undefined ||
    options.body !== undefined ||
    options.tags.length > 0 ||
    options.limit !== undefined
  );
}

function resolveDataDir(
  invocation: ParsedInvocation,
  config: AppConfig,
  env: MainEnvironment,
): string {
  const raw = invocation.options.dataDir;
  if (raw !== undefined) {
    if (raw.trim() === '') throw new UsageError('--data-dir requires a non-empty path');
    return resolve(env.cwd ?? process.cwd(), raw);
  }
  return resolve(env.homeDir ?? homedir(), config.storage.directory);
}

function reportError(error: unknown, io: CliIo): number {
  if (error instanceof AppError) {
    io.stderr(`${error.code}: ${error.message}`);
    if (error.code === 'USAGE_ERROR') {
      io.stderr(`${APP_NAME}: run "${APP_NAME} help" for usage.`);
    }
    return error.code === 'USAGE_ERROR' ? 2 : 1;
  }
  const message = error instanceof Error ? error.message : String(error);
  io.stderr(`UNEXPECTED_ERROR: ${message}`);
  return 1;
}

async function dispatch(
  invocation: ParsedInvocation,
  io: CliIo,
  env: MainEnvironment,
): Promise<number> {
  if (invocation.command === 'version') {
    if (invocation.positional.length > 0 || hasPayloadOptions(invocation)) {
      throw new UsageError('version does not accept positional arguments or note options');
    }
    io.stdout(`${APP_NAME} ${APP_VERSION}`);
    return 0;
  }

  if (invocation.command === 'help') {
    if (invocation.positional.length > 1) {
      throw new UsageError('help accepts at most one command name');
    }
    const topicToken = invocation.positional[0];
    let topic: CommandName | undefined;
    if (topicToken !== undefined) {
      topic = resolveCommandName(topicToken);
      if (topic === undefined) throw new UsageError(`Unknown command: ${topicToken}`);
    }
    if (hasPayloadOptions(invocation)) {
      throw new UsageError('help does not accept note options');
    }
    io.stdout(formatHelp(topic));
    return 0;
  }

  if (invocation.help) {
    io.stdout(formatHelp(invocation.command));
    return 0;
  }

  const config = await loadConfig(invocation.options.configFile);
  const dataDir = resolveDataDir(invocation, config, env);
  const storeFile = join(dataDir, config.storage.fileName);
  const store = new FileNoteStore(storeFile, config.notes);
  const service = new NotesService({ store, config });
  await executeCommand(invocation, { service, config, storeLocation: storeFile }, io);
  return 0;
}

/**
 * Thin CLI entry: parse arguments, bootstrap configuration and services, then
 * delegate to command handlers. Always resolves to a process exit code.
 */
export async function main(
  argv: readonly string[],
  io: CliIo = createProcessIo(),
  env: MainEnvironment = {},
): Promise<number> {
  let invocation: ParsedInvocation;
  try {
    invocation = parseArgs(argv);
  } catch (error) {
    return reportError(error, io);
  }
  try {
    return await dispatch(invocation, io, env);
  } catch (error) {
    return reportError(error, io);
  }
}
