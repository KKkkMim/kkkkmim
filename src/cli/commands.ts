import { UsageError, ValidationError } from '../core/errors.ts';
import type { AppConfig } from '../core/config.ts';
import { BATCH_ACTIONS, SORT_ORDERS } from '../core/models/features.ts';
import type {
  BatchAction,
  BatchMode,
  SortOrder,
  TagFilterMode,
} from '../core/models/features.ts';
import type { NotesService } from '../core/notes-service.ts';
import type { CommandName, ParsedInvocation } from './args.ts';
import type { CliIo } from './io.ts';
import {
  renderBatchRemove,
  renderBatchTag,
  renderJson,
  renderNote,
  renderSummaryList,
  renderTagStats,
} from './render.ts';
import { toInteger } from '../utils/validate.ts';

export type ActionCommand = Exclude<CommandName, 'help' | 'version'>;

export interface CommandEnvironment {
  service: NotesService;
  config: AppConfig;
  storeLocation: string;
}

type PayloadOption =
  | 'title'
  | 'body'
  | 'tag'
  | 'limit'
  | 'sort'
  | 'minCount'
  | 'allTags'
  | 'bestEffort';

const ALLOWED_PAYLOAD_OPTIONS: Record<ActionCommand, readonly PayloadOption[]> = {
  add: ['title', 'body', 'tag'],
  list: ['tag', 'limit'],
  show: [],
  search: ['tag', 'limit', 'sort', 'allTags'],
  tags: ['limit', 'minCount'],
  batch: ['tag', 'bestEffort'],
  remove: [],
  config: [],
};

function assertPositionalCount(invocation: ParsedInvocation, expected: number): void {
  if (invocation.positional.length !== expected) {
    const label =
      expected === 0
        ? 'no positional arguments'
        : `${expected} positional argument${expected === 1 ? '' : 's'}`;
    throw new UsageError(
      `${invocation.command} expects ${label}, received ${invocation.positional.length}`,
    );
  }
}

function rejectUnsupportedOptions(invocation: ParsedInvocation): void {
  const command = invocation.command as ActionCommand;
  const allowed = ALLOWED_PAYLOAD_OPTIONS[command];
  const { options } = invocation;
  if (options.title !== undefined && !allowed.includes('title')) {
    throw new UsageError(`${command} does not support --title`);
  }
  if (invocation.options.body !== undefined && !allowed.includes('body')) {
    throw new UsageError(`${command} does not support --body`);
  }
  if (invocation.options.tags.length > 0 && !allowed.includes('tag')) {
    throw new UsageError(`${command} does not support --tag`);
  }
  if (invocation.options.limit !== undefined && !allowed.includes('limit')) {
    throw new UsageError(`${command} does not support --limit`);
  }
}

function parseLimitOption(raw: string | undefined, config: AppConfig): number {
  if (raw === undefined) return config.notes.defaultListLimit;
  try {
    return toInteger(raw, '--limit', { min: 1, max: config.notes.maxListLimit });
  } catch (error) {
    if (error instanceof ValidationError) throw new UsageError(error.message);
    throw error;
  }
}

export async function executeCommand(
  invocation: ParsedInvocation,
  env: CommandEnvironment,
  io: CliIo,
): Promise<void> {
  const command = invocation.command as ActionCommand;
  const { config } = env;
  const pretty = config.output.prettyJson;
  const dateFormat = config.output.dateFormat;

  rejectUnsupportedOptions(invocation);

  switch (command) {
    case 'add': {
      assertPositionalCount(invocation, 0);
      if (invocation.options.title === undefined) {
        throw new UsageError('add requires --title <text>');
      }
      const note = await env.service.add({
        title: invocation.options.title,
        body: invocation.options.body ?? '',
        tags: invocation.options.tags,
      });
      if (invocation.json) io.stdout(renderJson(note, pretty));
      else io.stdout(`Created ${note.id}: ${note.title}`);
      return;
    }
    case 'list': {
      assertPositionalCount(invocation, 0);
      if (invocation.options.tags.length > 1) {
        throw new UsageError('list accepts at most one --tag filter');
      }
      const summaries = await env.service.list({
        limit: parseLimitOption(invocation.options.limit, config),
        tag: invocation.options.tags[0],
      });
      if (invocation.json) io.stdout(renderJson(summaries, pretty));
      else for (const line of renderSummaryList(summaries, dateFormat)) io.stdout(line);
      return;
    }
    case 'show': {
      assertPositionalCount(invocation, 1);
      const note = await env.service.get(invocation.positional[0]);
      if (invocation.json) io.stdout(renderJson(note, pretty));
      else for (const line of renderNote(note, dateFormat)) io.stdout(line);
      return;
    }
    case 'search': {
      if (invocation.positional.length === 0) {
        throw new UsageError('search requires a query');
      }
      const summaries = await env.service.search(invocation.positional.join(' '), {
        limit: parseLimitOption(invocation.options.limit, config),
      });
      if (invocation.json) io.stdout(renderJson(summaries, pretty));
      else for (const line of renderSummaryList(summaries, dateFormat)) io.stdout(line);
      return;
    }
    case 'remove': {
      assertPositionalCount(invocation, 1);
      const removed = await env.service.remove(invocation.positional[0]);
      if (invocation.json) io.stdout(renderJson({ removed }, pretty));
      else io.stdout(`Removed ${removed.id}: ${removed.title}`);
      return;
    }
    case 'config': {
      assertPositionalCount(invocation, 0);
      io.stdout(renderJson(config, pretty));
      return;
    }
  }
}
