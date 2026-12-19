import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT_FAILURE, EXIT_SUCCESS, EXIT_USAGE } from '../../src/cli/constants.ts';
import { main } from '../../src/cli/main.ts';
import { APP_NAME, APP_VERSION } from '../../src/cli/version.ts';
import { captureIo } from '../fixtures.ts';

interface RunResult {
  code: number;
  out: string;
  err: string;
  stdout: string[];
  stderr: string[];
}

interface RunEnv {
  homeDir?: string;
  cwd?: string;
}

async function tempDir(t: { after: (fn: () => Promise<void>) => void }, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function run(args: string[], env: RunEnv = {}): Promise<RunResult> {
  const captured = captureIo();
  const code = await main(args, captured.io, env);
  return {
    code,
    out: captured.text(),
    err: captured.errorText(),
    stdout: captured.stdout,
    stderr: captured.stderr,
  };
}

function sortedKeys(value: unknown): string[] {
  return Object.keys(value as Record<string, unknown>).sort();
}

test('successful commands write only to stdout and stay silent on stderr', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-contract-success-');
  const base = ['--data-dir', dir];

  const added = await run(['add', '--title', 'Contract note', '--body', 'body', '--tag', 'Work', '--json', ...base]);
  assert.equal(added.code, EXIT_SUCCESS);
  assert.equal(added.err, '');
  assert.equal(added.stderr.length, 0);
  assert.equal(added.stdout.length, 1);
  const note = JSON.parse(added.out) as { id: string; title: string; tags: string[] };
  assert.equal(note.title, 'Contract note');
  assert.deepEqual(note.tags, ['work']);

  const commands: string[][] = [
    ['list', ...base],
    ['list', '--json', ...base],
    ['show', note.id, ...base],
    ['show', note.id, '--json', ...base],
    ['search', 'contract', ...base],
    ['search', 'contract', '--json', ...base],
    ['tags', ...base],
    ['tags', '--json', ...base],
    ['batch', 'tag', '--tag', 'ops', note.id, '--json', ...base],
    ['config', ...base],
  ];
  for (const args of commands) {
    const result = await run(args);
    assert.equal(result.code, EXIT_SUCCESS, args.join(' '));
    assert.equal(result.err, '', args.join(' '));
    assert.equal(result.stderr.length, 0, args.join(' '));
    assert.ok(result.out.length > 0, args.join(' '));
  }
});

test('usage failures exit 2 with code, message and hint only on stderr', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-contract-usage-');
  const base = ['--data-dir', dir];
  const cases: Array<{ name: string; args: string[]; pattern: RegExp }> = [
    { name: 'unknown command', args: ['frobnicate'], pattern: /^USAGE_ERROR: Unknown command: frobnicate$/ },
    { name: 'unknown option', args: ['list', '--bogus'], pattern: /^USAGE_ERROR: Unknown option: --bogus$/ },
    { name: 'missing title', args: ['add', ...base], pattern: /^USAGE_ERROR: add requires --title <text>$/ },
    { name: 'missing value', args: ['add', '--title'], pattern: /^USAGE_ERROR: Option --title requires a value$/ },
    { name: 'inline flag value', args: ['--json=yes'], pattern: /^USAGE_ERROR: Option --json does not accept a value$/ },
    { name: 'missing positional', args: ['show', ...base], pattern: /^USAGE_ERROR: show expects 1 positional argument, received 0$/ },
    { name: 'extra positional', args: ['list', 'extra', ...base], pattern: /^USAGE_ERROR: list expects no positional arguments, received 1$/ },
    { name: 'bad limit', args: ['list', '--limit', '0', ...base], pattern: /^USAGE_ERROR: --limit must be between 1 and 200$/ },
    { name: 'non-numeric limit', args: ['list', '--limit', 'abc', ...base], pattern: /^USAGE_ERROR: --limit must be an integer/ },
    { name: 'too many tags on list', args: ['list', '--tag', 'a', '--tag', 'b', ...base], pattern: /^USAGE_ERROR: list accepts at most one --tag filter$/ },
    { name: 'unsupported option', args: ['list', '--title', 'x', ...base], pattern: /^USAGE_ERROR: list does not support --title$/ },
    { name: 'bad batch action', args: ['batch', 'frobnicate', 'n-1', ...base], pattern: /^USAGE_ERROR: Unknown batch action: frobnicate/ },
    { name: 'help arity', args: ['help', 'add', 'list'], pattern: /^USAGE_ERROR: help accepts at most one command name$/ },
    { name: 'help unknown topic', args: ['help', 'nope'], pattern: /^USAGE_ERROR: Unknown command: nope$/ },
    { name: 'version payload', args: ['version', 'extra'], pattern: /^USAGE_ERROR: version does not accept positional arguments or note options$/ },
    { name: 'blank data dir', args: ['list', '--data-dir', ''], pattern: /^USAGE_ERROR: --data-dir requires a non-empty path$/ },
  ];

  for (const entry of cases) {
    const result = await run(entry.args);
    assert.equal(result.code, EXIT_USAGE, entry.name);
    assert.equal(result.out, '', `${entry.name}: stdout must be empty`);
    assert.equal(result.stdout.length, 0, `${entry.name}: stdout lines`);
    assert.equal(result.stderr.length, 2, `${entry.name}: stderr lines`);
    assert.match(result.stderr[0], entry.pattern, entry.name);
    assert.equal(result.stderr[1], `${APP_NAME}: run "${APP_NAME} help" for usage.`, entry.name);
  }

  assert.deepEqual(await readdir(dir), []);
});

test('domain, storage and config failures exit 1 without the usage hint', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-contract-domain-');
  const base = ['--data-dir', dir];

  assert.equal((await run(['add', '--title', 'Alpha', '--body', 'a', ...base])).code, EXIT_SUCCESS);
  assert.equal((await run(['add', '--title', 'Beta', '--body', 'b', ...base])).code, EXIT_SUCCESS);

  const validation = await run(['add', '--title', '   ', ...base]);
  assert.equal(validation.code, EXIT_FAILURE);
  assert.equal(validation.out, '');
  assert.equal(validation.stderr.length, 1);
  assert.match(validation.stderr[0], /^VALIDATION_ERROR: title must not be empty/);

  const ambiguous = await run(['show', 'n-', ...base]);
  assert.equal(ambiguous.code, EXIT_FAILURE);
  assert.equal(ambiguous.out, '');
  assert.equal(ambiguous.stderr.length, 1);
  assert.match(ambiguous.stderr[0], /^VALIDATION_ERROR: /);

  const notFound = await run(['show', 'n-missing1', ...base]);
  assert.equal(notFound.code, EXIT_FAILURE);
  assert.equal(notFound.out, '');
  assert.equal(notFound.stderr.length, 1);
  assert.match(notFound.stderr[0], /^NOT_FOUND: No note matches "n-missing1"$/);

  const corruptDir = await tempDir(t, 'kkkkmim-contract-corrupt-');
  await writeFile(join(corruptDir, 'notes.json'), '{ corrupt', 'utf8');
  const storage = await run(['list', '--data-dir', corruptDir]);
  assert.equal(storage.code, EXIT_FAILURE);
  assert.equal(storage.out, '');
  assert.equal(storage.stderr.length, 1);
  assert.match(storage.stderr[0], /^STORAGE_ERROR: Notes file is not valid JSON/);

  const configDir = await tempDir(t, 'kkkkmim-contract-config-');
  const badConfig = join(configDir, 'bad.json');
  await writeFile(badConfig, '{ not json', 'utf8');
  const configError = await run(['list', '--config', badConfig, '--data-dir', configDir]);
  assert.equal(configError.code, EXIT_FAILURE);
  assert.equal(configError.out, '');
  assert.equal(configError.stderr.length, 1);
  assert.match(configError.stderr[0], /^CONFIG_ERROR: Configuration file is not valid JSON/);

  for (const result of [validation, ambiguous, notFound, storage, configError]) {
    assert.equal(result.err.includes(`run "${APP_NAME} help" for usage.`), false);
  }
});

test('unexpected errors are contained as UNEXPECTED_ERROR with exit code 1', async () => {
  const stderr: string[] = [];
  const errorIo = {
    stdout(): void {
      throw new Error('stdout closed');
    },
    stderr(line: string): void {
      stderr.push(line);
    },
  };
  const code = await main(['version'], errorIo);
  assert.equal(code, EXIT_FAILURE);
  assert.deepEqual(stderr, ['UNEXPECTED_ERROR: stdout closed']);

  const literalStderr: string[] = [];
  const literalIo = {
    stdout(): void {
      throw 'string failure';
    },
    stderr(line: string): void {
      literalStderr.push(line);
    },
  };
  const literalCode = await main(['help'], literalIo);
  assert.equal(literalCode, EXIT_FAILURE);
  assert.deepEqual(literalStderr, ['UNEXPECTED_ERROR: string failure']);
});

test('JSON output shapes stay stable for every command', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-contract-json-');
  const base = ['--data-dir', dir];

  const added = await run([
    'add',
    '--title',
    'Shape note',
    '--body',
    'first line\nsecond line',
    '--tag',
    'Work',
    '--json',
    ...base,
  ]);
  assert.equal(added.code, EXIT_SUCCESS, added.err);
  const note = JSON.parse(added.out) as { id: string; title: string; tags: string[] };
  assert.deepEqual(sortedKeys(note), ['body', 'createdAt', 'id', 'tags', 'title', 'updatedAt']);
  assert.equal(note.title, 'Shape note');

  const listed = await run(['list', '--json', ...base]);
  assert.equal(listed.code, EXIT_SUCCESS, listed.err);
  const summaries = JSON.parse(listed.out) as Array<{ id: string; preview: string; tags: string[] }>;
  assert.equal(summaries.length, 1);
  assert.deepEqual(sortedKeys(summaries[0]), ['createdAt', 'id', 'preview', 'tags', 'title', 'updatedAt']);
  assert.equal(summaries[0].id, note.id);
  assert.equal(typeof summaries[0].preview, 'string');
  assert.match(summaries[0].preview, /^first line/);
  assert.deepEqual(summaries[0].tags, ['work']);

  const shown = await run(['show', note.id, '--json', ...base]);
  assert.equal(shown.code, EXIT_SUCCESS, shown.err);
  assert.deepEqual(sortedKeys(JSON.parse(shown.out)), ['body', 'createdAt', 'id', 'tags', 'title', 'updatedAt']);

  const searched = await run(['search', 'shape', '--json', ...base]);
  assert.equal(searched.code, EXIT_SUCCESS, searched.err);
  const found = JSON.parse(searched.out) as Array<{ id: string }>;
  assert.deepEqual(found.map((item) => item.id), [note.id]);

  const tags = await run(['tags', '--json', ...base]);
  assert.equal(tags.code, EXIT_SUCCESS, tags.err);
  const stats = JSON.parse(tags.out) as Array<{ tag: string; count: number }>;
  assert.deepEqual(stats, [{ tag: 'work', count: 1 }]);
  assert.deepEqual(sortedKeys(stats[0]), ['count', 'tag']);

  const tagged = await run(['batch', 'tag', '--tag', 'ops', note.id, '--json', ...base]);
  assert.equal(tagged.code, EXIT_SUCCESS, tagged.err);
  const tagResult = JSON.parse(tagged.out) as {
    action: string;
    updated: Array<{ tags: string[] }>;
    unchanged: unknown[];
    skipped: unknown[];
  };
  assert.deepEqual(sortedKeys(tagResult), ['action', 'skipped', 'unchanged', 'updated']);
  assert.equal(tagResult.action, 'tag');
  assert.deepEqual(tagResult.updated[0].tags, ['work', 'ops']);
  assert.deepEqual(tagResult.unchanged, []);
  assert.deepEqual(tagResult.skipped, []);

  const second = await run(['add', '--title', 'Remove me', '--json', ...base]);
  assert.equal(second.code, EXIT_SUCCESS, second.err);
  const secondNote = JSON.parse(second.out) as { id: string };
  const removed = await run(['remove', secondNote.id, '--json', ...base]);
  assert.equal(removed.code, EXIT_SUCCESS, removed.err);
  const removeResult = JSON.parse(removed.out) as { removed: { id: string; title: string } };
  assert.deepEqual(sortedKeys(removeResult), ['removed']);
  assert.equal(removeResult.removed.id, secondNote.id);

  const batchRemoved = await run(['batch', 'remove', note.id, '--json', ...base]);
  assert.equal(batchRemoved.code, EXIT_SUCCESS, batchRemoved.err);
  const batchRemove = JSON.parse(batchRemoved.out) as {
    action: string;
    remaining: number;
    removed: Array<{ id: string }>;
    skipped: string[];
  };
  assert.deepEqual(sortedKeys(batchRemove), ['action', 'remaining', 'removed', 'skipped']);
  assert.equal(batchRemove.action, 'remove');
  assert.equal(batchRemove.remaining, 0);
  assert.deepEqual(batchRemove.removed.map((item) => item.id), [note.id]);
  assert.deepEqual(batchRemove.skipped, []);

  const config = await run(['config', ...base]);
  assert.equal(config.code, EXIT_SUCCESS, config.err);
  assert.deepEqual(sortedKeys(JSON.parse(config.out)), ['notes', 'output', 'storage', 'version']);

  const emptyDir = await tempDir(t, 'kkkkmim-contract-empty-');
  const emptyBase = ['--data-dir', emptyDir];
  assert.equal((await run(['list', '--json', ...emptyBase])).out, '[]');
  assert.equal((await run(['list', ...emptyBase])).out, 'No notes found.');
  assert.equal((await run(['tags', '--json', ...emptyBase])).out, '[]');
  assert.equal((await run(['tags', ...emptyBase])).out, 'No tags found.');
  assert.equal((await run(['search', 'nothing', '--json', ...emptyBase])).out, '[]');
  assert.equal((await run(['search', 'nothing', ...emptyBase])).out, 'No notes found.');
});

test('global options, short flags, inline values, aliases and -- work in any position', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-contract-flags-');
  const base = ['--data-dir', dir];

  const added = await run(['--json', '--data-dir', dir, 'add', '-t', 'Short note', '-b', 'body text', '-g', 'Ops']);
  assert.equal(added.code, EXIT_SUCCESS, added.err);
  const note = JSON.parse(added.out) as { id: string; title: string; tags: string[] };
  assert.equal(note.title, 'Short note');
  assert.deepEqual(note.tags, ['ops']);

  const ls = await run(['-j', '--data-dir', dir, 'ls']);
  assert.equal(ls.code, EXIT_SUCCESS, ls.err);
  assert.equal((JSON.parse(ls.out) as Array<{ id: string }>)[0].id, note.id);

  const get = await run(['get', note.id.slice(0, 7), '--json', ...base]);
  assert.equal(get.code, EXIT_SUCCESS, get.err);
  assert.equal((JSON.parse(get.out) as { id: string }).id, note.id);

  const find = await run(['find', 'body', '--json', ...base]);
  assert.equal(find.code, EXIT_SUCCESS, find.err);
  assert.equal((JSON.parse(find.out) as Array<{ id: string }>)[0].id, note.id);

  const inline = await run(['add', '--title=Inline title', '--body=inline body', '--tag=Dev', '--json', ...base]);
  assert.equal(inline.code, EXIT_SUCCESS, inline.err);
  const inlineNote = JSON.parse(inline.out) as { id: string; title: string; tags: string[] };
  assert.equal(inlineNote.title, 'Inline title');
  assert.deepEqual(inlineNote.tags, ['dev']);

  const dashQuery = await run(['search', ...base, '--json', '--', '-dash-query']);
  assert.equal(dashQuery.code, EXIT_SUCCESS, dashQuery.err);
  assert.deepEqual(JSON.parse(dashQuery.out), []);

  const removed = await run(['rm', note.id, ...base]);
  assert.equal(removed.code, EXIT_SUCCESS, removed.err);
  assert.equal(removed.out, `Removed ${note.id}: Short note`);
  const remaining = await run(['ls', '--json', ...base]);
  assert.equal(remaining.code, EXIT_SUCCESS, remaining.err);
  assert.deepEqual(
    (JSON.parse(remaining.out) as Array<{ id: string }>).map((item) => item.id),
    [inlineNote.id],
  );
});

test('help and version short-circuit without touching configuration or storage', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-contract-help-');
  const env: RunEnv = { homeDir: join(dir, 'home'), cwd: dir };
  const missingConfig = join(dir, 'missing.json');

  const general = await run(['help'], env);
  assert.equal(general.code, EXIT_SUCCESS);
  assert.equal(general.err, '');
  assert.match(general.out, new RegExp(`^${APP_NAME} ${APP_VERSION}`));

  const noArgs = await run([], env);
  assert.equal(noArgs.code, EXIT_SUCCESS);
  assert.equal(noArgs.out, general.out);

  const commands = ['add', 'list', 'show', 'search', 'tags', 'batch', 'remove', 'config', 'help', 'version'];
  for (const command of commands) {
    const topic = await run(['help', command], env);
    assert.equal(topic.code, EXIT_SUCCESS, command);
    assert.equal(topic.err, '', command);
    assert.match(topic.out, new RegExp(`Usage: ${APP_NAME} ${command}`), command);
  }

  const aliasHelp = await run(['help', 'ls'], env);
  const listHelp = await run(['help', 'list'], env);
  assert.equal(aliasHelp.code, EXIT_SUCCESS);
  assert.equal(aliasHelp.out, listHelp.out);

  const helpWithBadConfig = await run(['add', '--help', '--config', missingConfig], env);
  assert.equal(helpWithBadConfig.code, EXIT_SUCCESS);
  assert.equal(helpWithBadConfig.err, '');
  assert.match(helpWithBadConfig.out, new RegExp(`Usage: ${APP_NAME} add`));

  for (const args of [['version'], ['--version'], ['-v']]) {
    const version = await run(args, env);
    assert.equal(version.code, EXIT_SUCCESS, args.join(' '));
    assert.equal(version.err, '', args.join(' '));
    assert.equal(version.out, `${APP_NAME} ${APP_VERSION}`, args.join(' '));
  }

  const versionWithMissingConfig = await run(['version', '--config', missingConfig, '--data-dir', join(dir, 'never')], env);
  assert.equal(versionWithMissingConfig.code, EXIT_SUCCESS);
  assert.equal(versionWithMissingConfig.out, `${APP_NAME} ${APP_VERSION}`);
  assert.deepEqual(await readdir(dir), []);
});
