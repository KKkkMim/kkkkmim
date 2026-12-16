import type { CommandName } from './args.ts';
import { APP_NAME, APP_VERSION } from './version.ts';

const GENERAL_HELP = [
  `${APP_NAME} ${APP_VERSION} — personal developer notes`,
  '',
  'Usage:',
  `  ${APP_NAME} <command> [options]`,
  '',
  'Commands:',
  '  add       Create a note (--title required; --body and --tag optional)',
  '  list      List recent notes (--limit, --tag)',
  '  show      Show one note by id or unique id prefix',
  '  search    Search notes by text',
  '  remove    Delete a note by id or unique id prefix',
  '  config    Print the resolved configuration',
  '  help      Show help for a command',
  '  version   Print the version',
  '',
  'Global options:',
  '  -j, --json             Print machine-readable JSON output',
  '      --data-dir <path>  Directory holding the notes file',
  '      --config <path>    JSON file merged over the default configuration',
  '  -h, --help             Show help',
  '  -v, --version          Show version',
  '',
  `Run "${APP_NAME} help <command>" for command-specific details.`,
].join('\n');

const COMMAND_HELP: Record<CommandName, string> = {
  add: [
    `Usage: ${APP_NAME} add --title <text> [--body <text>] [--tag <tag> ...]`,
    '',
    'Create a new note. The title is required; tags are lowercased and de-duplicated.',
    '',
    'Options:',
    '  -t, --title <text>  Note title (required)',
    '  -b, --body <text>   Note body (optional, defaults to empty)',
    '  -g, --tag <tag>     Attach a tag; may be repeated',
    '  -j, --json          Print the created note as JSON',
  ].join('\n'),
  list: [
    `Usage: ${APP_NAME} list [--limit <n>] [--tag <tag>]`,
    '',
    'List notes ordered by most recently updated first.',
    '',
    'Options:',
    '  -l, --limit <n>  Maximum number of notes to print',
    '  -g, --tag <tag>  Only list notes carrying this tag',
    '  -j, --json       Print the summaries as JSON',
  ].join('\n'),
  show: [
    `Usage: ${APP_NAME} show <id-or-prefix>`,
    '',
    'Print a single note. A unique id prefix is sufficient.',
  ].join('\n'),
  search: [
    `Usage: ${APP_NAME} search <query> [--limit <n>]`,
    '',
    'Search titles, bodies and tags (case-insensitive).',
  ].join('\n'),
  remove: [
    `Usage: ${APP_NAME} remove <id-or-prefix>`,
    '',
    'Delete a note. A unique id prefix is sufficient.',
  ].join('\n'),
  config: [
    `Usage: ${APP_NAME} config [--config <path>] [--data-dir <path>]`,
    '',
    'Print the resolved configuration as JSON.',
  ].join('\n'),
  help: [
    `Usage: ${APP_NAME} help [command]`,
    '',
    'Show general help or help for a single command.',
  ].join('\n'),
  version: [
    `Usage: ${APP_NAME} version`,
    '',
    'Print the application version.',
  ].join('\n'),
};

export function formatHelp(command?: CommandName): string {
  if (command === undefined) return GENERAL_HELP;
  return COMMAND_HELP[command];
}
