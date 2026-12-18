import { UsageError } from '../core/errors.ts';

export type CommandName =
  | 'add'
  | 'list'
  | 'show'
  | 'search'
  | 'tags'
  | 'batch'
  | 'remove'
  | 'config'
  | 'help'
  | 'version';

const COMMAND_NAMES: readonly CommandName[] = [
  'add',
  'list',
  'show',
  'search',
  'tags',
  'batch',
  'remove',
  'config',
  'help',
  'version',
];

const COMMAND_ALIASES: Record<string, CommandName> = {
  ls: 'list',
  rm: 'remove',
  get: 'show',
  find: 'search',
};

export function resolveCommandName(input: string): CommandName | undefined {
  const normalized = input.trim().toLowerCase();
  if ((COMMAND_NAMES as readonly string[]).includes(normalized)) {
    return normalized as CommandName;
  }
  return COMMAND_ALIASES[normalized];
}

export interface CliOptions {
  title?: string;
  body?: string;
  tags: string[];
  limit?: string;
  sort?: string;
  minCount?: string;
  allTags?: boolean;
  bestEffort?: boolean;
  dataDir?: string;
  configFile?: string;
}

export interface ParsedInvocation {
  command: CommandName;
  positional: string[];
  options: CliOptions;
  json: boolean;
  help: boolean;
}

/**
 * True when the invocation carries command-payload options (`--title`,
 * `--body`, `--tag`, `--limit`, `--sort`, `--min-count`, `--all-tags`,
 * `--best-effort`). Used to reject them on `help`/`version` and to check
 * per-command support.
 */
export function hasPayloadOptions(invocation: ParsedInvocation): boolean {
  const { options } = invocation;
  return (
    options.title !== undefined ||
    options.body !== undefined ||
    options.tags.length > 0 ||
    options.limit !== undefined ||
    options.sort !== undefined ||
    options.minCount !== undefined ||
    options.allTags === true ||
    options.bestEffort === true
  );
}

type ValueField =
  | 'title'
  | 'body'
  | 'tag'
  | 'limit'
  | 'sort'
  | 'minCount'
  | 'dataDir'
  | 'configFile';

const VALUE_FLAGS: Record<string, ValueField> = {
  '--title': 'title',
  '-t': 'title',
  '--body': 'body',
  '-b': 'body',
  '--tag': 'tag',
  '-g': 'tag',
  '--limit': 'limit',
  '-l': 'limit',
  '--sort': 'sort',
  '-s': 'sort',
  '--min-count': 'minCount',
  '--data-dir': 'dataDir',
  '--config': 'configFile',
};

function rejectInlineValue(name: string, inlineValue: string | undefined): void {
  if (inlineValue !== undefined) {
    throw new UsageError(`Option ${name} does not accept a value`);
  }
}

export function parseArgs(argv: readonly string[]): ParsedInvocation {
  if (!Array.isArray(argv)) {
    throw new UsageError('arguments must be an array of strings');
  }
  const positionalTokens: string[] = [];
  const options: CliOptions = { tags: [] };
  let json = false;
  let help = false;
  let version = false;
  let endOfOptions = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (typeof token !== 'string') {
      throw new UsageError(`Argument at index ${index} must be a string`);
    }
    if (!endOfOptions && token === '--') {
      endOfOptions = true;
      continue;
    }
    if (endOfOptions || !token.startsWith('-') || token === '-') {
      positionalTokens.push(token);
      continue;
    }

    const equalsIndex = token.indexOf('=');
    const name = equalsIndex === -1 ? token : token.slice(0, equalsIndex);
    const inlineValue = equalsIndex === -1 ? undefined : token.slice(equalsIndex + 1);

    if (name === '--json' || name === '-j') {
      rejectInlineValue(name, inlineValue);
      json = true;
      continue;
    }
    if (name === '--help' || name === '-h') {
      rejectInlineValue(name, inlineValue);
      help = true;
      continue;
    }
    if (name === '--version' || name === '-v') {
      rejectInlineValue(name, inlineValue);
      version = true;
      continue;
    }
    if (name === '--all-tags') {
      rejectInlineValue(name, inlineValue);
      options.allTags = true;
      continue;
    }
    if (name === '--best-effort') {
      rejectInlineValue(name, inlineValue);
      options.bestEffort = true;
      continue;
    }

    const field = VALUE_FLAGS[name];
    if (field === undefined) {
      throw new UsageError(`Unknown option: ${name}`);
    }
    let value = inlineValue;
    if (value === undefined) {
      const next = argv[index + 1];
      if (next === undefined || (next.length > 1 && next.startsWith('-'))) {
        throw new UsageError(`Option ${name} requires a value`);
      }
      value = next;
      index += 1;
    }
    switch (field) {
      case 'title':
        options.title = value;
        break;
      case 'body':
        options.body = value;
        break;
      case 'tag':
        options.tags.push(value);
        break;
      case 'limit':
        options.limit = value;
        break;
      case 'sort':
        options.sort = value;
        break;
      case 'minCount':
        options.minCount = value;
        break;
      case 'dataDir':
        options.dataDir = value;
        break;
      case 'configFile':
        options.configFile = value;
        break;
    }
  }

  const rawCommand = positionalTokens.shift();
  let command: CommandName;
  if (version) {
    command = 'version';
  } else if (rawCommand === undefined) {
    command = 'help';
    help = true;
  } else {
    const resolved = resolveCommandName(rawCommand);
    if (resolved === undefined) {
      throw new UsageError(`Unknown command: ${rawCommand}`);
    }
    command = resolved;
  }
  if (command === 'help') help = true;

  return {
    command,
    positional: positionalTokens,
    options,
    json,
    help,
  };
}
