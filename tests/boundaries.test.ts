import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, StorageError, ValidationError } from '../src/core/errors.ts';
import { freezeConfig, mergeConfig, sanitizeConfig, validateConfig } from '../src/core/config.ts';
import { createNote, createNoteSummary, normalizeNoteInput, validateNote, validateNoteLimits } from '../src/core/note.ts';
import { appendNote, collectNoteIds, removeNoteById } from '../src/core/note-collection.ts';
import {
  filterNotesByTag,
  resolveNote,
  searchNotes,
  sortByRecency,
  summarizeNotes,
} from '../src/core/note-query.ts';
import { NotesService } from '../src/core/notes-service.ts';
import { MemoryStore, makeConfig } from './fixtures.ts';

const NOW = new Date('2026-12-16T12:00:00.000Z');

function rawConfig(): Record<string, unknown> {
  return structuredClone(makeConfig()) as unknown as Record<string, unknown>;
}

test('validateConfig reports missing required values with their full path', () => {
  const missingVersion = rawConfig();
  delete missingVersion.version;
  assert.throws(
    () => validateConfig(missingVersion),
    (error: unknown) =>
      error instanceof ConfigError && /config\.version: is required \(missing value\)/.test(error.message),
  );

  const missingStorage = rawConfig();
  delete missingStorage.storage;
  assert.throws(() => validateConfig(missingStorage), /config\.storage: is required \(missing value\)/);

  const missingLimit = rawConfig();
  delete (missingLimit.notes as Record<string, unknown>).maxTags;
  assert.throws(
    () => validateConfig(missingLimit),
    /config\.notes\.maxTags: is required \(missing value\)/,
  );

  const missingFormat = rawConfig();
  delete (missingFormat.output as Record<string, unknown>).dateFormat;
  assert.throws(
    () => validateConfig(missingFormat),
    /config\.output\.dateFormat: is required \(missing value\)/,
  );

  const missingBoolean = rawConfig();
  delete (missingBoolean.output as Record<string, unknown>).prettyJson;
  assert.throws(() => validateConfig(missingBoolean), /config\.output\.prettyJson: is required/);
});

test('validateConfig rejects prototype-polluting keys and unsafe integers', () => {
  const serialized = JSON.stringify(makeConfig());
  const polluted = JSON.parse(
    serialized.replace('{', '{"__proto__":{"admin":true},'),
  ) as Record<string, unknown>;
  assert.throws(
    () => validateConfig(polluted),
    (error: unknown) => error instanceof ConfigError && /unknown key\(s\): __proto__/.test(error.message),
  );

  const unsafe = rawConfig();
  (unsafe.notes as Record<string, unknown>).maxTags = 1e21;
  assert.throws(() => validateConfig(unsafe), /must be an integer|must be a safe integer/);

  const negative = rawConfig();
  (negative.notes as Record<string, unknown>).maxListLimit = -5;
  assert.throws(() => validateConfig(negative), /between 1 and 1000/);
});

test('sanitizeConfig and freezeConfig return immutable configuration snapshots', () => {
  const sanitized = sanitizeConfig(makeConfig());
  assert.deepEqual(sanitized, validateConfig(makeConfig()));
  assert.equal(Object.isFrozen(sanitized), true);
  assert.equal(Object.isFrozen(sanitized.storage), true);
  assert.equal(Object.isFrozen(sanitized.notes), true);
  assert.equal(Object.isFrozen(sanitized.output), true);
  assert.throws(() => {
    (sanitized.notes as { maxTags: number }).maxTags = 1;
  }, TypeError);
  assert.equal(freezeConfig(sanitized), sanitized);

  assert.throws(
    () => sanitizeConfig('nope'),
    (error: unknown) => error instanceof ConfigError && /config: expected an object/.test(error.message),
  );

  const merged = mergeConfig(sanitized, { output: { dateFormat: 'date' } });
  assert.equal(merged.output.dateFormat, 'date');
  assert.equal(sanitized.output.dateFormat, 'iso');
  assert.notEqual(merged, sanitized);
});

test('note input guards reject unknown keys, bad options and invalid limits', () => {
  const note = createNote({ title: 'Valid' }, { id: 'n-guard001', now: NOW });

  assert.throws(
    () => normalizeNoteInput({ title: 'ok', typo: true } as unknown as { title: string }),
    (error: unknown) =>
      error instanceof ValidationError && /note input has unknown key\(s\): typo/.test(error.message),
  );
  assert.throws(() => createNote({ title: 'ok' }, null as never), /note options must be an object/);
  assert.throws(
    () => createNote({ title: 'ok' }, { now: NOW, limits: { ...createNoteLimits(), maxTags: -1 } }),
    /note limits\.maxTags must be between 0 and 100/,
  );
  assert.throws(() => validateNoteLimits(null), /note limits must be an object/);

  assert.throws(
    () => validateNote({ ...note, extra: 'field' }),
    (error: unknown) =>
      error instanceof ValidationError && /stored note has unknown key\(s\): extra/.test(error.message),
  );
  assert.throws(() => createNoteSummary(note, 0), /preview length must be between 1 and/);
  assert.throws(() => createNoteSummary(note, 1.5), /preview length must be an integer/);
  assert.throws(() => createNoteSummary(null as never), /note must be an object/);
});

function createNoteLimits() {
  return structuredClone(makeConfig().notes);
}

test('note collection helpers validate their inputs before mutating snapshots', () => {
  const first = createNote({ title: 'First' }, { id: 'n-cguard01', now: NOW });
  const second = createNote({ title: 'Second' }, { id: 'n-cguard02', now: NOW });

  assert.throws(() => appendNote([first], first), /already exists/);
  assert.throws(() => appendNote('nope' as never, second), /notes must be an array/);
  assert.throws(() => appendNote([first], { id: 'bad id' } as never), /note\.id may only contain/);
  assert.throws(() => collectNoteIds([{ id: 'bad id' }] as never), /notes\[0\]\.id may only contain/);
  assert.throws(() => removeNoteById([first], ''), /note id must be at least 2 characters/);
  assert.throws(() => collectNoteIds(null as never), /notes must be an array/);
});

test('query helpers reject malformed note lists and empty criteria', () => {
  const note = createNote({ title: 'Query target' }, { id: 'n-qguard01', now: NOW });
  const notes = [note];

  assert.throws(() => resolveNote('nope' as never, note.id), /notes must be an array/);
  assert.throws(() => sortByRecency(null as never), /notes must be an array/);
  assert.throws(() => summarizeNotes([null] as never), /notes\[0\] must be an object/);
  assert.throws(() => searchNotes(notes, '   '), /search query must not be empty/);
  assert.throws(() => filterNotesByTag(notes, ''), /tag filter must not be empty/);
  assert.throws(() => filterNotesByTag(notes, 42 as never), /tag filter must be a string/);
});

test('NotesService validates injected dependencies and config limits at construction', () => {
  const config = makeConfig();
  const store = new MemoryStore();

  assert.throws(
    () => new NotesService({ store, config, now: 'later' as never }),
    /NotesService now must be a function/,
  );
  assert.throws(
    () => new NotesService({ store, config, generateId: 7 as never }),
    /NotesService generateId must be a function/,
  );
  assert.throws(
    () => new NotesService({ store, config: { ...config, notes: undefined } as never }),
    /requires a resolved configuration/,
  );

  const badLimits = makeConfig();
  badLimits.notes.maxListLimit = 0;
  assert.throws(
    () => new NotesService({ store, config: badLimits }),
    /config\.notes\.maxListLimit must be between 1 and 1000/,
  );

  const badDefault = makeConfig();
  badDefault.notes.defaultListLimit = badDefault.notes.maxListLimit + 1;
  assert.throws(() => new NotesService({ store, config: badDefault }), /config\.notes\.defaultListLimit/);
});

test('NotesService fails fast on invalid lookups and inputs before touching storage', async () => {
  let reads = 0;
  let writes = 0;
  const store = {
    readAll: async () => {
      reads += 1;
      return [];
    },
    writeAll: async () => {
      writes += 1;
    },
    describe: () => 'spy://notes',
  };
  const service = new NotesService({ store, config: makeConfig(), now: () => NOW });

  await assert.rejects(service.get('   '), (error: unknown) => error instanceof ValidationError && /note id must not be empty/.test(error.message));
  await assert.rejects(service.remove(''), (error: unknown) => error instanceof ValidationError && /note id must not be empty/.test(error.message));
  await assert.rejects(
    service.add({ title: 'Valid', extra: true } as unknown as { title: string }),
    (error: unknown) => error instanceof ValidationError && /note input has unknown key\(s\): extra/.test(error.message),
  );
  assert.equal(reads, 0);
  assert.equal(writes, 0);

  const invalidGenerator = new NotesService({
    store,
    config: makeConfig(),
    now: () => NOW,
    generateId: () => 'bad id',
  });
  await assert.rejects(
    invalidGenerator.add({ title: 'Valid' }),
    (error: unknown) => error instanceof StorageError && /ID generator returned an invalid id/.test(error.message),
  );
  assert.equal(writes, 0);
});
