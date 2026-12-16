import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_VERSION, mergeConfig, validateConfig } from '../src/core/config.ts';
import { ConfigError } from '../src/core/errors.ts';
import { DEFAULT_CONFIG_PATH, loadConfig, loadDefaultConfig } from '../src/io/config.ts';
import { makeConfig } from './fixtures.ts';

async function readDefaultJson(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(DEFAULT_CONFIG_PATH, 'utf8')) as Record<string, unknown>;
}

test('bundled default.json validates and matches makeConfig fixture', async () => {
  const raw = await readDefaultJson();
  const config = validateConfig(raw);
  assert.equal(config.version, CONFIG_VERSION);
  assert.deepEqual(config, makeConfig());

  const loaded = await loadDefaultConfig();
  assert.deepEqual(loaded, config);
  assert.equal(loaded.storage.directory, '.kkkkmim');
});

test('validateConfig rejects unsupported version and unknown keys', async () => {
  const raw = await readDefaultJson();
  assert.throws(
    () => validateConfig({ ...raw, version: 2 }),
    (error: unknown) => error instanceof ConfigError && /config\.version/.test(error.message),
  );
  assert.throws(
    () => validateConfig({ ...raw, extra: true }),
    (error: unknown) => error instanceof ConfigError && /unknown key\(s\): extra/.test(error.message),
  );
  assert.throws(() => validateConfig('nope'), (error: unknown) => error instanceof ConfigError);
  assert.throws(() => validateConfig({ ...raw, storage: null }), /config\.storage: expected an object/);
});

test('validateConfig rejects unsafe storage paths', async () => {
  const raw = await readDefaultJson();
  const withStorage = (storage: Record<string, unknown>): unknown => ({
    ...raw,
    storage: { ...(raw.storage as Record<string, unknown>), ...storage },
  });
  assert.throws(() => validateConfig(withStorage({ fileName: '../notes.json' })), /plain file name/);
  assert.throws(() => validateConfig(withStorage({ fileName: 'sub/notes.json' })), /plain file name/);
  assert.throws(() => validateConfig(withStorage({ fileName: '   ' })), /config\.storage\.fileName/);
  assert.throws(() => validateConfig(withStorage({ directory: '/etc/kkkkmim' })), /safe relative directory/);
  assert.throws(() => validateConfig(withStorage({ directory: '../outside' })), /safe relative directory/);
  assert.throws(() => validateConfig(withStorage({ directory: 'C:\\notes' })), /safe relative directory/);
  assert.doesNotThrow(() => validateConfig(withStorage({ directory: 'notes/data' })));
});

test('validateConfig enforces numeric bounds and cross-field constraints', async () => {
  const raw = await readDefaultJson();
  const notes = raw.notes as Record<string, unknown>;
  const withNotes = (patch: Record<string, unknown>): unknown => ({
    ...raw,
    notes: { ...notes, ...patch },
  });
  assert.throws(() => validateConfig(withNotes({ maxTags: 1.5 })), /expected an integer/);
  assert.throws(() => validateConfig(withNotes({ maxTags: -1 })), /between 0 and 100/);
  assert.throws(() => validateConfig(withNotes({ maxTitleLength: 0 })), /between 1 and 1000/);
  assert.throws(
    () => validateConfig(withNotes({ defaultListLimit: 999 })),
    /config\.notes\.defaultListLimit: must be between 1 and 200/,
  );
  assert.throws(() => validateConfig(withNotes({ idLength: 2 })), /between 4 and 64/);
  assert.throws(() => validateConfig(withNotes({ idPrefix: 'bad-prefix' })), /only letters and digits/);
  assert.throws(() => validateConfig(withNotes({ maxBodyLength: '5000' })), /expected an integer/);
});

test('validateConfig validates output settings', async () => {
  const raw = await readDefaultJson();
  const withOutput = (output: Record<string, unknown>): unknown => ({
    ...raw,
    output: { ...(raw.output as Record<string, unknown>), ...output },
  });
  assert.throws(() => validateConfig(withOutput({ dateFormat: 'relative' })), /iso, date, datetime/);
  assert.throws(() => validateConfig(withOutput({ prettyJson: 'yes' })), /expected a boolean/);
});

test('mergeConfig applies partial overrides and keeps remaining defaults', () => {
  const base = makeConfig();
  const merged = mergeConfig(base, {
    notes: { defaultListLimit: 5, maxTags: 3 },
    output: { dateFormat: 'date' },
  });
  assert.equal(merged.notes.defaultListLimit, 5);
  assert.equal(merged.notes.maxTags, 3);
  assert.equal(merged.notes.maxTitleLength, 120);
  assert.equal(merged.output.dateFormat, 'date');
  assert.equal(merged.output.prettyJson, true);
  assert.equal(base.notes.defaultListLimit, 20);
});

test('mergeConfig rejects unknown keys and invalid merged values', () => {
  const base = makeConfig();
  assert.throws(() => mergeConfig(base, { unknown: 1 }), /unknown key\(s\): unknown/);
  assert.throws(() => mergeConfig(base, { notes: { nope: 1 } }), /config\.notes: unknown key\(s\): nope/);
  assert.throws(() => mergeConfig(base, { notes: null }), /config\.notes: expected an object/);
  assert.throws(() => mergeConfig(base, [] as unknown), /config: expected an object/);
  assert.throws(() => mergeConfig(base, { version: 9 }), /config\.version: must be 1/);
  assert.throws(() => mergeConfig(base, { notes: { defaultListLimit: 500 } }), /defaultListLimit/);
  assert.throws(() => mergeConfig(base, { output: { dateFormat: 'nope' } }), /dateFormat/);
});

test('loadConfig merges a user configuration file and reports IO errors', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kkkkmim-config-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const overridePath = join(dir, 'user.json');
  await writeFile(overridePath, JSON.stringify({ notes: { defaultListLimit: 3 } }), 'utf8');
  const loaded = await loadConfig(overridePath);
  assert.equal(loaded.notes.defaultListLimit, 3);
  assert.equal(loaded.notes.maxListLimit, 200);

  const invalidJsonPath = join(dir, 'broken.json');
  await writeFile(invalidJsonPath, '{ not json', 'utf8');
  await assert.rejects(
    loadConfig(invalidJsonPath),
    (error: unknown) => error instanceof ConfigError && /not valid JSON/.test(error.message),
  );

  const missingPath = join(dir, 'missing.json');
  await assert.rejects(
    loadConfig(missingPath),
    (error: unknown) => error instanceof ConfigError && /Unable to read configuration file/.test(error.message),
  );

  await assert.rejects(
    loadConfig('   '),
    (error: unknown) => error instanceof ConfigError && /non-empty string/.test(error.message),
  );
});
