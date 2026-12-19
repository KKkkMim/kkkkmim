import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_NAME, APP_VERSION } from '../../src/cli/version.ts';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI_ENTRY = join(ROOT_DIR, 'src', 'cli', 'index.ts');

interface ProcessResult {
  code: number;
  out: string;
  err: string;
}

async function tempDir(t: { after: (fn: () => Promise<void>) => void }, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function runCli(args: readonly string[], options: { cwd?: string } = {}): Promise<ProcessResult> {
  return new Promise((resolveResult, rejectResult) => {
    const child = spawn(process.execPath, [CLI_ENTRY, ...args], {
      cwd: options.cwd ?? ROOT_DIR,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      err += chunk;
    });
    child.on('error', rejectResult);
    child.on('close', (code, signal) => {
      if (signal !== null) {
        rejectResult(new Error(`CLI process terminated by signal ${signal}`));
        return;
      }
      resolveResult({ code: code ?? 1, out, err });
    });
  });
}

test('CLI process executes a full note lifecycle across invocations', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-proc-flow-');
  const base = ['--data-dir', dir];

  const added = await runCli(['add', '--title', 'Process note', '--body', 'line one\nline two', '--tag', 'Work', '--json', ...base]);
  assert.equal(added.code, 0, added.err);
  assert.equal(added.err, '');
  const note = JSON.parse(added.out) as { id: string; title: string; tags: string[]; body: string };
  assert.match(note.id, /^n-[a-z0-9]{8}$/);
  assert.deepEqual(note.tags, ['work']);
  assert.equal(note.body, 'line one\nline two');

  const listed = await runCli(['list', '--json', ...base]);
  assert.equal(listed.code, 0, listed.err);
  const summaries = JSON.parse(listed.out) as Array<{ id: string; title: string }>;
  assert.deepEqual(summaries.map((item) => item.id), [note.id]);

  const shown = await runCli(['show', note.id.slice(0, 7), ...base]);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, new RegExp(`ID: ${note.id}`));
  assert.match(shown.out, /line two/);

  const searched = await runCli(['search', 'process', '--json', ...base]);
  assert.equal(searched.code, 0, searched.err);
  assert.deepEqual((JSON.parse(searched.out) as Array<{ id: string }>).map((item) => item.id), [note.id]);

  const tagged = await runCli(['batch', 'tag', '--tag', 'ops', note.id, ...base]);
  assert.equal(tagged.code, 0, tagged.err);
  assert.match(tagged.out, /Tagged 1 note/);

  const removed = await runCli(['remove', note.id, '--json', ...base]);
  assert.equal(removed.code, 0, removed.err);
  assert.equal((JSON.parse(removed.out) as { removed: { id: string } }).removed.id, note.id);

  const empty = await runCli(['list', '--json', ...base]);
  assert.equal(empty.code, 0, empty.err);
  assert.deepEqual(JSON.parse(empty.out), []);

  const stored = JSON.parse(await readFile(join(dir, 'notes.json'), 'utf8')) as {
    version: number;
    notes: unknown[];
  };
  assert.equal(stored.version, 1);
  assert.deepEqual(stored.notes, []);
  assert.deepEqual((await readdir(dir)).filter((name) => name.endsWith('.tmp')), []);
});

test('CLI process reports usage errors with exit code 2 and clean stdout', async () => {
  const unknown = await runCli(['frobnicate']);
  assert.equal(unknown.code, 2);
  assert.equal(unknown.out, '');
  assert.equal(unknown.err, `USAGE_ERROR: Unknown command: frobnicate\n${APP_NAME}: run "${APP_NAME} help" for usage.\n`);

  const missingTitle = await runCli(['add', '--body', 'no title']);
  assert.equal(missingTitle.code, 2);
  assert.equal(missingTitle.out, '');
  assert.match(missingTitle.err, /^USAGE_ERROR: add requires --title <text>/);
  assert.match(missingTitle.err, /run "kkkkmim help" for usage\./);

  const badLimit = await runCli(['list', '--limit', 'abc']);
  assert.equal(badLimit.code, 2);
  assert.equal(badLimit.out, '');
  assert.match(badLimit.err, /^USAGE_ERROR: --limit must be an integer/);
});

test('CLI process reports domain and I/O failures with exit code 1', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-proc-errors-');

  const missing = await runCli(['show', 'n-missing1', '--data-dir', dir]);
  assert.equal(missing.code, 1);
  assert.equal(missing.out, '');
  assert.match(missing.err, /^NOT_FOUND: No note matches "n-missing1"/);

  const validation = await runCli(['add', '--title', '   ', '--data-dir', dir]);
  assert.equal(validation.code, 1);
  assert.equal(validation.out, '');
  assert.match(validation.err, /^VALIDATION_ERROR: title must not be empty/);

  const corruptDir = await tempDir(t, 'kkkkmim-proc-corrupt-');
  await writeFile(join(corruptDir, 'notes.json'), '{ corrupt', 'utf8');
  const storage = await runCli(['list', '--data-dir', corruptDir]);
  assert.equal(storage.code, 1);
  assert.equal(storage.out, '');
  assert.match(storage.err, /^STORAGE_ERROR: Notes file is not valid JSON/);

  const configDir = await tempDir(t, 'kkkkmim-proc-config-');
  const badConfig = join(configDir, 'bad.json');
  await writeFile(badConfig, '{ not json', 'utf8');
  const configError = await runCli(['list', '--config', badConfig, '--data-dir', configDir]);
  assert.equal(configError.code, 1);
  assert.equal(configError.out, '');
  assert.match(configError.err, /^CONFIG_ERROR: Configuration file is not valid JSON/);

  for (const result of [missing, validation, storage, configError]) {
    assert.equal(result.err.includes(`run "${APP_NAME} help" for usage.`), false);
  }
});

test('CLI process resolves relative --data-dir and --config from its working directory', async (t) => {
  const cwd = await tempDir(t, 'kkkkmim-proc-cwd-');

  const added = await runCli(['add', '--title', 'Relative note', '--body', 'stored in cwd', '--data-dir', 'relative-data'], { cwd });
  assert.equal(added.code, 0, added.err);
  assert.match(added.out.trim(), /^Created n-[a-z0-9]{8}: Relative note$/, 'text add output shape');

  const stored = JSON.parse(await readFile(join(cwd, 'relative-data', 'notes.json'), 'utf8')) as {
    notes: Array<{ title: string }>;
  };
  assert.equal(stored.notes.length, 1);
  assert.equal(stored.notes[0].title, 'Relative note');

  const configPath = join(cwd, 'compact.json');
  await writeFile(configPath, JSON.stringify({ output: { prettyJson: false } }), 'utf8');

  const listed = await runCli(['list', '--json', '--config', 'compact.json', '--data-dir', 'relative-data'], { cwd });
  assert.equal(listed.code, 0, listed.err);
  const compact = listed.out.trim();
  assert.equal(compact.includes('\n'), false, 'compact JSON expected when prettyJson is false');
  const summaries = JSON.parse(compact) as Array<{ title: string }>;
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].title, 'Relative note');

  const config = await runCli(['config', '--config', 'compact.json'], { cwd });
  assert.equal(config.code, 0, config.err);
  assert.equal(config.out.trim().includes('\n'), false);
  const parsed = JSON.parse(config.out) as { output: { prettyJson: boolean } };
  assert.equal(parsed.output.prettyJson, false);
});

test('CLI process short-circuits help and version without touching storage', async (t) => {
  const cwd = await tempDir(t, 'kkkkmim-proc-help-');

  const help = await runCli(['help'], { cwd });
  assert.equal(help.code, 0);
  assert.equal(help.err, '');
  assert.match(help.out, new RegExp(`^${APP_NAME} ${APP_VERSION}`));

  const commandHelp = await runCli(['add', '--help', '--config', 'missing.json'], { cwd });
  assert.equal(commandHelp.code, 0);
  assert.equal(commandHelp.err, '');
  assert.match(commandHelp.out, new RegExp(`Usage: ${APP_NAME} add`));

  for (const args of [['version'], ['--version'], ['-v']]) {
    const version = await runCli(args, { cwd });
    assert.equal(version.code, 0, args.join(' '));
    assert.equal(version.err, '', args.join(' '));
    assert.equal(version.out, `${APP_NAME} ${APP_VERSION}\n`, args.join(' '));
  }

  const neverDir = join(cwd, 'never-created');
  const versionWithDataDir = await runCli(['version', '--data-dir', neverDir], { cwd });
  assert.equal(versionWithDataDir.code, 0);
  await assert.rejects(access(neverDir));
  assert.deepEqual(await readdir(cwd), []);
});
