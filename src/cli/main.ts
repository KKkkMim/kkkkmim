import { AppError, UsageError } from '../core/errors.ts';
import type { CommandName, ParsedInvocation } from './args.ts';
import { hasPayloadOptions, parseArgs, resolveCommandName } from './args.ts';
import { executeCommand } from './commands.ts';
import { createCommandEnvironment } from './context.ts';
import type { CliEnvironment } from './context.ts';
import { EXIT_FAILURE, EXIT_SUCCESS, EXIT_USAGE } from './constants.ts';
import { formatHelp } from './help.ts';
import { createProcessIo } from './io.ts';
import type { CliIo } from './io.ts';
import { APP_NAME, APP_VERSION } from './version.ts';

export type MainEnvironment = CliEnvironment;

function reportError(error: unknown, io: CliIo): number {
  if (error instanceof AppError) {
    io.stderr(`${error.code}: ${error.message}`);
    if (error.code === 'USAGE_ERROR') {
      io.stderr(`${APP_NAME}: run "${APP_NAME} help" for usage.`);
    }
    return error.code === 'USAGE_ERROR' ? EXIT_USAGE : EXIT_FAILURE;
  }
  const message = error instanceof Error ? error.message : String(error);
  io.stderr(`UNEXPECTED_ERROR: ${message}`);
  return EXIT_FAILURE;
}

async function dispatch(
  invocation: ParsedInvocation,
  io: CliIo,
  env: CliEnvironment,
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
