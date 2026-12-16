import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli/main.ts';
import { captureIo } from './fixtures.ts';

interface RunResult {
  code: number;
  out: string;
  err: string;
}

async function tempDir(t: { after: (fn: () => Promise<void>) => void }, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function run(args: string[], env: { homeDir?: string; cwd?: string } = {}): Promise<RunResult> {
  const captured = captureIo();
  const code = await main(args, captured.io, env);
  return { code, out: captured.text(), err: captured.errorText() };
}

test('CLI supports add, list, show, search and remove end to end', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-cli-');
  const base = ['--data-dir', dir];

  const added = await run([
    'add',
    '--title',
    'First note',
    '--body',
    'hello world\nsecond line',
    '--tag',
    'Work',
    '--tag',
    'dev',
    '--json',
    ...base,
  ]);
  assert.equal(added.code, 0, added.err);
  const note = JSON.parse(added.out) as { id: string; title: string; tags: string[]; body: string };
  assert.match(note.id, /^n-[a-z0-9]{8}$/);
  assert.equal(note.title, 'First note');
  assert.deepEqual(note.tags, ['work', 'dev']);
  assert.equal(note.body, 'hello world\nsecond line');

  const textAdd = await run(['add', '--title', 'Second note', '--body', 'release checklist', ...base]);
  assert.equal(textAdd.code, 0, textAdd.err);
  assert.match(textAdd.out, /^Created n-[a-z0-9]{8}: Second note$/);

  const listJson = await run(['list', '--json', ...base]);
  assert.equal(listJson.code, 0, listJson.err);
  const summaries = JSON.parse(listJson.out) as Array<{ id: string; title: string; preview: string }>;
  assert.equal(summaries.length, 2);
  assert.equal(summaries[0].title, 'Second note');
  assert.equal(summaries[0].preview, 'release checklist');

  const listText = await run(['list', ...base]);
  assert.equal(listText.code, 0, listText.err);
  assert.match(listText.out, /First note/);
  assert.match(listText.out, /\[work, dev\]/);

  const listByTag = await run(['list', '--tag', 'WORK', '--json', ...base]);
  assert.equal(listByTag.code, 0, listByTag.err);
  const tagged = JSON.parse(listByTag.out) as Array<{ id: string }>;
  assert.deepEqual(tagged.map((item) => item.id), [note.id]);

  const shown = await run(['show', note.id.slice(0, 7), '--json', ...base]);
  assert.equal(shown.code, 0, shown.err);
  assert.equal((JSON.parse(shown.out) as { id: string }).id, note.id);

  const shownText = await run(['show', note.id, ...base]);
  assert.equal(shownText.code, 0, shownText.err);
  assert.match(shownText.out, /ID: n-[a-z0-9]{8}/);
  assert.match(shownText.out, /second line/);

  const found = await run(['search', 'release', '--json', ...base]);
  assert.equal(found.code, 0, found.err);
  const foundList = JSON.parse(found.out) as Array<{ title: string }>;
  assert.deepEqual(foundList.map((item) => item.title), ['Second note']);

  const missing = await run(['search', 'nothing-here', ...base]);
  assert.equal(missing.code, 0, missing.err);
  assert.equal(missing.out, 'No notes found.');

  const removed = await run(['remove', note.id, ...base]);
  assert.equal(removed.code, 0, removed.err);
  assert.equal(removed.out, `Removed ${note.id}: First note`);

  const afterRemove = await run(['list', '--json', ...base]);
  const remaining = JSON.parse(afterRemove.out) as Array<{ title: string }>;
  assert.deepEqual(remaining.map((item) => item.title), ['Second note']);

  const stored = JSON.parse(await readFile(join(dir, 'notes.json'), 'utf8')) as {
    version: number;
    notes: Array<{ id: string; title: string }>;
  };
  assert.equal(stored.version, 1);
  assert.equal(stored.notes.length, 1);
  assert.equal(stored.notes[0].id, summaries[0].id);
  assert.equal(stored.notes[0].title, 'Second note');
});

test('CLI uses the configured directory under the home directory by default', async (t) => {
  const home = await tempDir(t, 'kkkkmim-home-');
  const env = { homeDir: home, cwd: home };

  const added = await run(['add', '--title', 'Home note', '--body', 'stored in home'], env);
  assert.equal(added.code, 0, added.err);

  const expectedFile = join(home, '.kkkkmim', 'notes.json');
  await access(expectedFile);
  const loaded = JSON.parse(await readFile(expectedFile, 'utf8')) as {
    notes: Array<{ title: string; body: string }>;
  };
  assert.equal(loaded.notes.length, 1);
  assert.equal(loaded.notes[0].title, 'Home note');

  const listed = await run(['list', '--json'], env);
  assert.equal(listed.code, 0, listed.err);
  assert.equal((JSON.parse(listed.out) as Array<{ title: string }>)[0].title, 'Home note');
});

test('CLI merges an override configuration and prints resolved config', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-override-');
  const configPath = join(dir, 'user.json');
  await writeFile(
    configPath,
    JSON.stringify({ notes: { defaultListLimit: 1 }, output: { prettyJson: false, dateFormat: 'date' } }),
    'utf8',
  );

  const printed = await run(['config', '--config', configPath, '--data-dir', dir]);
  assert.equal(printed.code, 0, printed.err);
  assert.equal(printed.out.includes('\n'), false, 'compact JSON expected when prettyJson is false');
  const config = JSON.parse(printed.out) as { notes: { defaultListLimit: number }; output: { dateFormat: string } };
  assert.equal(config.notes.defaultListLimit, 1);
  assert.equal(config.output.dateFormat, 'date');

  const first = await run(['add', '--title', 'One', '--config', configPath, '--data-dir', dir]);
  assert.equal(first.code, 0, first.err);
  const second = await run(['add', '--title', 'Two', '--config', configPath, '--data-dir', dir]);
  assert.equal(second.code, 0, second.err);

  const defaultLimited = await run(['list', '--json', '--config', configPath, '--data-dir', dir]);
  assert.equal(defaultLimited.code, 0, defaultLimited.err);
  assert.equal(defaultLimited.out.includes('\n'), false);
  const summaries = JSON.parse(defaultLimited.out) as Array<{ title: string }>;
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].title, 'Two');
});

test('CLI help and version output without touching storage', async () => {
  const general = await run(['help']);
  assert.equal(general.code, 0);
  assert.match(general.out, /^kkkkmim 0\.1\.0/);
  assert.match(general.out, /Usage:/);
  assert.match(general.out, /add\s+Create a note/);

  const noArgs = await run([]);
  assert.equal(noArgs.code, 0);
  assert.equal(noArgs.out, general.out);

  const addHelp = await run(['add', '--help']);
  assert.equal(addHelp.code, 0);
  assert.match(addHelp.out, /kkkkmim add --title <text>/);
  assert.match(addHelp.out, /--tag <tag>/);

  const helpTopic = await run(['help', 'list']);
  assert.equal(helpTopic.code, 0);
  assert.match(helpTopic.out, /kkkkmim list \[--limit <n>\] \[--tag <tag>\]/);

  const version = await run(['version']);
  assert.equal(version.code, 0);
  assert.equal(version.out, 'kkkkmim 0.1.0');

  const flagVersion = await run(['--version']);
  assert.equal(flagVersion.code, 0);
  assert.equal(flagVersion.out, 'kkkkmim 0.1.0');
});

test('CLI maps failures to readable errors and exit codes', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-errors-');
  const base = ['--data-dir', dir];

  const missingTitle = await run(['add', ...base]);
  assert.equal(missingTitle.code, 2);
  assert.match(missingTitle.err, /USAGE_ERROR: add requires --title <text>/);

  const emptyTitle = await run(['add', '--title', '   ', ...base]);
  assert.equal(emptyTitle.code, 1);
  assert.match(emptyTitle.err, /VALIDATION_ERROR: title must not be empty/);

  const notFound = await run(['show', 'n-missing1', ...base]);
  assert.equal(notFound.code, 1);
  assert.match(notFound.err, /NOT_FOUND: No note matches "n-missing1"/);

  const badLimit = await run(['list', '--limit', '0', ...base]);
  assert.equal(badLimit.code, 2);
  assert.match(badLimit.err, /USAGE_ERROR: --limit must be between 1 and 200/);

  const nonNumericLimit = await run(['list', '--limit', 'abc', ...base]);
  assert.equal(nonNumericLimit.code, 2);
  assert.match(nonNumericLimit.err, /USAGE_ERROR: --limit must be an integer/);

  const unsupportedOption = await run(['list', '--title', 'x', ...base]);
  assert.equal(unsupportedOption.code, 2);
  assert.match(unsupportedOption.err, /USAGE_ERROR: list does not support --title/);

  const extraPositional = await run(['show', 'a', 'b', ...base]);
  assert.equal(extraPositional.code, 2);
  assert.match(extraPositional.err, /show expects 1 positional argument, received 2/);

  const extraListPositional = await run(['list', 'extra', ...base]);
  assert.equal(extraListPositional.code, 2);
  assert.match(extraListPositional.err, /list expects no positional arguments/);

  const unknownCommand = await run(['frobnicate']);
  assert.equal(unknownCommand.code, 2);
  assert.match(unknownCommand.err, /USAGE_ERROR: Unknown command: frobnicate/);

  const unknownFlag = await run(['list', '--bogus']);
  assert.equal(unknownFlag.code, 2);
  assert.match(unknownFlag.err, /USAGE_ERROR: Unknown option: --bogus/);

  const emptyDataDir = await run(['list', '--data-dir', '']);
  assert.equal(emptyDataDir.code, 2);
  assert.match(emptyDataDir.err, /USAGE_ERROR: --data-dir requires a non-empty path/);

  const tooManyTags = await run(['list', '--tag', 'a', '--tag', 'b', ...base]);
  assert.equal(tooManyTags.code, 2);
  assert.match(tooManyTags.err, /list accepts at most one --tag filter/);

  const helpExtra = await run(['help', 'add', 'list']);
  assert.equal(helpExtra.code, 2);
  assert.match(helpExtra.err, /help accepts at most one command name/);

  const helpUnknown = await run(['help', 'nope']);
  assert.equal(helpUnknown.code, 2);
  assert.match(helpUnknown.err, /Unknown command: nope/);

  const versionExtra = await run(['version', 'extra']);
  assert.equal(versionExtra.code, 2);
  assert.match(versionExtra.err, /version does not accept positional arguments or note options/);

  const emptySearch = await run(['search', ...base]);
  assert.equal(emptySearch.code, 2);
  assert.match(emptySearch.err, /search requires a query/);

  const removalWithoutId = await run(['remove', ...base]);
  assert.equal(removalWithoutId.code, 2);
  assert.match(removalWithoutId.err, /remove expects 1 positional argument, received 0/);
});

test('CLI reports configuration errors before running a command', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-config-errors-');
  const invalidConfig = join(dir, 'invalid.json');
  await writeFile(invalidConfig, '{ not json', 'utf8');

  const broken = await run(['list', '--config', invalidConfig, '--data-dir', dir]);
  assert.equal(broken.code, 1);
  assert.match(broken.err, /CONFIG_ERROR: Configuration file is not valid JSON/);

  const missing = await run(['list', '--config', join(dir, 'missing.json'), '--data-dir', dir]);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /CONFIG_ERROR: Unable to read configuration file/);

  const unknownKey = join(dir, 'unknown.json');
  await writeFile(unknownKey, JSON.stringify({ notes: { typo: true } }), 'utf8');
  const rejected = await run(['list', '--config', unknownKey, '--data-dir', dir]);
  assert.equal(rejected.code, 1);
  assert.match(rejected.err, /CONFIG_ERROR: Invalid configuration at config\.notes: unknown key\(s\): typo/);
});

test('CLI surfaces storage corruption as a storage error', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-corrupt-');
  await writeFile(join(dir, 'notes.json'), '{ corrupt', 'utf8');
  const result = await run(['list', '--data-dir', dir]);
  assert.equal(result.code, 1);
  assert.match(result.err, /STORAGE_ERROR: Notes file is not valid JSON/);
});
