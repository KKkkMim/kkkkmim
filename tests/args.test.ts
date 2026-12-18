import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UsageError } from '../src/core/errors.ts';
import { hasPayloadOptions, parseArgs, resolveCommandName } from '../src/cli/args.ts';

function isUsageError(error: unknown, pattern: RegExp): boolean {
  return error instanceof UsageError && error.code === 'USAGE_ERROR' && pattern.test(error.message);
}

test('empty arguments fall back to general help', () => {
  const invocation = parseArgs([]);
  assert.equal(invocation.command, 'help');
  assert.equal(invocation.help, true);
  assert.deepEqual(invocation.positional, []);
  assert.equal(invocation.json, false);
  assert.deepEqual(invocation.options, { tags: [] });
});

test('add parses long and short options, repeated tags and inline values', () => {
  const invocation = parseArgs([
    'add',
    '--title',
    'Hello',
    '-b',
    'Body text',
    '--tag',
    'Work',
    '--tag=dev',
    '-g',
    'ops',
    '--json',
  ]);
  assert.equal(invocation.command, 'add');
  assert.equal(invocation.json, true);
  assert.equal(invocation.help, false);
  assert.deepEqual(invocation.positional, []);
  assert.equal(invocation.options.title, 'Hello');
  assert.equal(invocation.options.body, 'Body text');
  assert.deepEqual(invocation.options.tags, ['Work', 'dev', 'ops']);
});

test('short flags and aliases resolve to canonical commands', () => {
  assert.equal(parseArgs(['-t', 'Short title']).command, 'help');
  assert.equal(parseArgs(['ls']).command, 'list');
  assert.equal(parseArgs(['list']).command, 'list');
  assert.equal(parseArgs(['rm', 'n-1']).command, 'remove');
  assert.equal(parseArgs(['get', 'n-1']).command, 'show');
  assert.equal(parseArgs(['find', 'query']).command, 'search');
  assert.equal(resolveCommandName(' LS '), 'list');
  assert.equal(resolveCommandName('unknown'), undefined);
});

test('list and search keep positional arguments and limits', () => {
  const list = parseArgs(['list', '--limit', '5', '-g', 'dev']);
  assert.equal(list.command, 'list');
  assert.equal(list.options.limit, '5');
  assert.deepEqual(list.options.tags, ['dev']);

  const search = parseArgs(['search', 'release', 'notes', '--limit=3']);
  assert.equal(search.command, 'search');
  assert.deepEqual(search.positional, ['release', 'notes']);
  assert.equal(search.options.limit, '3');
});

test('help and version flags select the right commands', () => {
  const help = parseArgs(['--help']);
  assert.equal(help.command, 'help');
  assert.equal(help.help, true);

  const addHelp = parseArgs(['add', '--help']);
  assert.equal(addHelp.command, 'add');
  assert.equal(addHelp.help, true);

  const version = parseArgs(['--version']);
  assert.equal(version.command, 'version');

  const shortVersion = parseArgs(['-v']);
  assert.equal(shortVersion.command, 'version');

  const helpTopic = parseArgs(['help', 'add']);
  assert.equal(helpTopic.command, 'help');
  assert.deepEqual(helpTopic.positional, ['add']);
});

test('global path options are captured', () => {
  const invocation = parseArgs(['list', '--data-dir', '/tmp/notes', '--config=/tmp/user.json']);
  assert.equal(invocation.options.dataDir, '/tmp/notes');
  assert.equal(invocation.options.configFile, '/tmp/user.json');
});

test('the double dash terminator stops option parsing', () => {
  const invocation = parseArgs(['search', '--', '--weird', '-t']);
  assert.equal(invocation.command, 'search');
  assert.deepEqual(invocation.positional, ['--weird', '-t']);
  assert.equal(invocation.options.title, undefined);
});

test('unknown options and commands raise UsageError', () => {
  assert.throws(() => parseArgs(['--nope']), (error: unknown) => isUsageError(error, /Unknown option: --nope/));
  assert.throws(() => parseArgs(['list', '-x']), (error: unknown) => isUsageError(error, /Unknown option: -x/));
  assert.throws(() => parseArgs(['launch']), (error: unknown) => isUsageError(error, /Unknown command: launch/));
});

test('missing or malformed option values raise UsageError', () => {
  assert.throws(() => parseArgs(['add', '--title']), (error: unknown) => isUsageError(error, /--title requires a value/));
  assert.throws(
    () => parseArgs(['add', '--title', '--json']),
    (error: unknown) => isUsageError(error, /--title requires a value/),
  );
  assert.throws(
    () => parseArgs(['list', '--json=true']),
    (error: unknown) => isUsageError(error, /--json does not accept a value/),
  );
  assert.throws(
    () => parseArgs(['list', '--help=yes']),
    (error: unknown) => isUsageError(error, /--help does not accept a value/),
  );
  assert.equal(parseArgs(['add', '--title=']).options.title, '');
  assert.equal(parseArgs(['add', '--body', '-']).options.body, '-');
});

test('non-array or non-string arguments are rejected', () => {
  assert.throws(() => parseArgs('add' as unknown as string[]), /arguments must be an array/);
  assert.throws(() => parseArgs([42] as unknown as string[]), /Argument at index 0 must be a string/);
});

test('feature flags parse for search, tags and batch', () => {
  const search = parseArgs(['search', '--tag', 'work', '--tag=ops', '--all-tags', '--sort', 'title', '-s', 'id']);
  assert.equal(search.command, 'search');
  assert.deepEqual(search.options.tags, ['work', 'ops']);
  assert.equal(search.options.allTags, true);
  assert.equal(search.options.sort, 'id');

  const tags = parseArgs(['tags', '--min-count', '2', '--limit', '5']);
  assert.equal(tags.command, 'tags');
  assert.equal(tags.options.minCount, '2');
  assert.equal(tags.options.limit, '5');
  assert.equal(tags.options.bestEffort, undefined);

  const batch = parseArgs(['batch', 'remove', 'n-1', 'n-2', '--best-effort']);
  assert.equal(batch.command, 'batch');
  assert.deepEqual(batch.positional, ['remove', 'n-1', 'n-2']);
  assert.equal(batch.options.bestEffort, true);
  assert.equal(batch.options.allTags, undefined);

  assert.equal(resolveCommandName('tags'), 'tags');
  assert.equal(resolveCommandName(' BATCH '), 'batch');

  assert.throws(
    () => parseArgs(['search', '--all-tags=yes']),
    (error: unknown) => isUsageError(error, /--all-tags does not accept a value/),
  );
  assert.throws(
    () => parseArgs(['batch', 'remove', '--best-effort=1']),
    (error: unknown) => isUsageError(error, /--best-effort does not accept a value/),
  );
  assert.throws(
    () => parseArgs(['search', '--sort']),
    (error: unknown) => isUsageError(error, /--sort requires a value/),
  );

  assert.equal(hasPayloadOptions(parseArgs(['help', '--all-tags'])), true);
  assert.equal(hasPayloadOptions(parseArgs(['version', '--best-effort'])), true);
  assert.equal(hasPayloadOptions(parseArgs(['list', '--sort', 'title'])), true);
  assert.equal(hasPayloadOptions(parseArgs(['list'])), false);
});
