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
  if (options.body !== undefined && !allowed.includes('body')) {
    throw new UsageError(`${command} does not support --body`);
  }
  if (options.tags.length > 0 && !allowed.includes('tag')) {
    throw new UsageError(`${command} does not support --tag`);
  }
  if (options.limit !== undefined && !allowed.includes('limit')) {
    throw new UsageError(`${command} does not support --limit`);
  }
  if (options.sort !== undefined && !allowed.includes('sort')) {
    throw new UsageError(`${command} does not support --sort`);
  }
  if (options.minCount !== undefined && !allowed.includes('minCount')) {
    throw new UsageError(`${command} does not support --min-count`);
  }
  if (options.allTags === true && !allowed.includes('allTags')) {
    throw new UsageError(`${command} does not support --all-tags`);
  }
  if (options.bestEffort === true && !allowed.includes('bestEffort')) {
    throw new UsageError(`${command} does not support --best-effort`);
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

function parseMinCountOption(raw: string | undefined, config: AppConfig): number | undefined {
  if (raw === undefined) return undefined;
  try {
    return toInteger(raw, '--min-count', { min: 1, max: config.notes.maxListLimit });
  } catch (error) {
    if (error instanceof ValidationError) throw new UsageError(error.message);
    throw error;
  }
}

function parseSortOption(raw: string | undefined): SortOrder {
  if (raw === undefined) return 'recency';
  const normalized = raw.trim().toLowerCase();
  if (!(SORT_ORDERS as readonly string[]).includes(normalized)) {
    throw new UsageError(`--sort must be one of: ${SORT_ORDERS.join(', ')}`);
  }
  return normalized as SortOrder;
}

function parseTagMode(allTags: boolean | undefined): TagFilterMode {
  return allTags === true ? 'all' : 'any';
}

function parseBatchMode(bestEffort: boolean | undefined): BatchMode {
  return bestEffort === true ? 'best-effort' : 'strict';
}

function parseBatchAction(raw: string): BatchAction {
  const normalized = raw.trim().toLowerCase();
  if (!(BATCH_ACTIONS as readonly string[]).includes(normalized)) {
    throw new UsageError(
      `Unknown batch action: ${raw} (expected ${BATCH_ACTIONS.join(', ')})`,
    );
  }
  return normalized as BatchAction;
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
      const tags = invocation.options.tags;
      if (invocation.positional.length === 0 && tags.length === 0) {
        throw new UsageError('search requires a query or at least one --tag filter');
      }
      const limit = parseLimitOption(invocation.options.limit, config);
      const sort = parseSortOption(invocation.options.sort);
      const tagMode = parseTagMode(invocation.options.allTags);
      const summaries =
        invocation.positional.length === 0
          ? await env.service.filter({ tags, tagMode, sort }, { limit })
          : await env.service.search(invocation.positional.join(' '), {
              limit,
              tags,
              tagMode,
              sort,
            });
      if (invocation.json) io.stdout(renderJson(summaries, pretty));
      else for (const line of renderSummaryList(summaries, dateFormat)) io.stdout(line);
      return;
    }
    case 'tags': {
      assertPositionalCount(invocation, 0);
      const stats = await env.service.listTags({
        limit:
          invocation.options.limit === undefined
            ? undefined
            : parseLimitOption(invocation.options.limit, config),
        minCount: parseMinCountOption(invocation.options.minCount, config),
      });
      if (invocation.json) io.stdout(renderJson(stats, pretty));
      else for (const line of renderTagStats(stats)) io.stdout(line);
      return;
    }
    case 'batch': {
      const [actionToken, ...targets] = invocation.positional;
      if (actionToken === undefined) {
        throw new UsageError('batch requires an action: remove, tag or untag');
      }
      const action = parseBatchAction(actionToken);
      if (targets.length === 0) {
        throw new UsageError(`batch ${action} requires at least one note id`);
      }
      const mode = parseBatchMode(invocation.options.bestEffort);
      if (action === 'remove') {
        if (invocation.options.tags.length > 0) {
          throw new UsageError('batch remove does not support --tag');
        }
        const result = await env.service.batchRemove(targets, { mode });
        if (invocation.json) {
          io.stdout(
            renderJson(
              {
                action,
                removed: result.removed,
                remaining: result.notes.length,
                skipped: result.skipped,
              },
              pretty,
            ),
          );
        } else {
          for (const line of renderBatchRemove(result)) io.stdout(line);
        }
        return;
      }
      if (invocation.options.tags.length === 0) {
        throw new UsageError(`batch ${action} requires at least one --tag`);
      }
      const result =
        action === 'tag'
          ? await env.service.batchAddTags(targets, invocation.options.tags, { mode })
          : await env.service.batchRemoveTags(targets, invocation.options.tags, { mode });
      if (invocation.json) {
        io.stdout(
          renderJson(
            {
              action,
              updated: result.updated,
              unchanged: result.unchanged,
              skipped: result.skipped,
            },
            pretty,
          ),
        );
      } else {
        for (const line of renderBatchTag(action, result)) io.stdout(line);
      }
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
