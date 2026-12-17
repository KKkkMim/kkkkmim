import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CONFIG_BOUNDS,
  CONFIG_VERSION,
  DEFAULT_ID_LENGTH,
  DEFAULT_ID_PREFIX,
  DEFAULT_PREVIEW_LENGTH,
  MAX_SEARCH_QUERY_LENGTH,
  STORE_FORMAT_VERSION,
} from '../src/core/constants.ts';
import { StorageError } from '../src/core/errors.ts';
import { DEFAULT_NOTE_LIMITS, toNotesSettings } from '../src/core/models/index.ts';
import { createNote } from '../src/core/note.ts';
import { NotesService } from '../src/core/notes-service.ts';
import { DEFAULT_CONFIG_PATH } from '../src/io/config.ts';
import { FileNoteStore, decodeStoreDocument, encodeStoreDocument } from '../src/io/file-store.ts';
import { MemoryStore, makeConfig } from './fixtures.ts';

async function readDefaultJson(): Promise<{
  version: number;
  storage: { fileName: string; directory: string };
  notes: Record<string, number | string>;
}> {
  return JSON.parse(await readFile(DEFAULT_CONFIG_PATH, 'utf8')) as {
    version: number;
    storage: { fileName: string; directory: string };
    notes: Record<string, number | string>;
  };
}

test('shared constants agree with the bundled default configuration', async () => {
  const raw = await readDefaultJson();
  assert.equal(raw.version, CONFIG_VERSION);
  assert.equal(raw.notes.idPrefix, DEFAULT_ID_PREFIX);
  assert.equal(raw.notes.idLength, DEFAULT_ID_LENGTH);
  assert.equal(raw.notes.maxTitleLength, DEFAULT_NOTE_LIMITS.maxTitleLength);
  assert.equal(raw.notes.maxBodyLength, DEFAULT_NOTE_LIMITS.maxBodyLength);
  assert.equal(raw.notes.maxTagLength, DEFAULT_NOTE_LIMITS.maxTagLength);
  assert.equal(raw.notes.maxTags, DEFAULT_NOTE_LIMITS.maxTags);
  assert.equal(Object.isFrozen(DEFAULT_NOTE_LIMITS), true);
  assert.equal(DEFAULT_PREVIEW_LENGTH, 80);
  assert.equal(MAX_SEARCH_QUERY_LENGTH, 200);
});

test('CONFIG_BOUNDS contain every numeric default within its range', async () => {
  const raw = await readDefaultJson();
  const ranges: Array<[number, { readonly min: number; readonly max: number }, string]> = [
    [raw.notes.maxListLimit as number, CONFIG_BOUNDS.maxListLimit, 'maxListLimit'],
    [raw.notes.maxTitleLength as number, CONFIG_BOUNDS.maxTitleLength, 'maxTitleLength'],
    [raw.notes.maxBodyLength as number, CONFIG_BOUNDS.maxBodyLength, 'maxBodyLength'],
    [raw.notes.maxTagLength as number, CONFIG_BOUNDS.maxTagLength, 'maxTagLength'],
    [raw.notes.maxTags as number, CONFIG_BOUNDS.maxTags, 'maxTags'],
    [raw.notes.idLength as number, CONFIG_BOUNDS.idLength, 'idLength'],
    [raw.storage.fileName.length, CONFIG_BOUNDS.fileNameLength, 'fileNameLength'],
    [raw.storage.directory.length, CONFIG_BOUNDS.directoryLength, 'directoryLength'],
    [String(raw.notes.idPrefix).length, CONFIG_BOUNDS.idPrefixLength, 'idPrefixLength'],
  ];
  for (const [value, bound, name] of ranges) {
    assert.equal(Number.isInteger(value), true, `${name} default must be an integer`);
    assert.ok(value >= bound.min && value <= bound.max, `${name} default ${value} outside bounds`);
  }
  assert.equal(Object.isFrozen(CONFIG_BOUNDS), true);
  assert.equal(Object.isFrozen(CONFIG_BOUNDS.maxTags), true);
});

test('toNotesSettings projects only the notes-related configuration', () => {
  const config = makeConfig();
  config.notes.maxTitleLength = 42;
  config.notes.defaultListLimit = 7;
  config.notes.idPrefix = 'note';
  config.notes.idLength = 12;
  const settings = toNotesSettings(config);
  assert.deepEqual(settings, {
    limits: { maxTitleLength: 42, maxBodyLength: 5000, maxTagLength: 32, maxTags: 10 },
    idPrefix: 'note',
    idLength: 12,
    defaultListLimit: 7,
    maxListLimit: 200,
  });
  assert.equal(Object.isFrozen(settings), false);
});

test('NotesService exposes projected settings and tracks config updates', () => {
  const config = makeConfig();
  const service = new NotesService({ store: new MemoryStore(), config });
  assert.equal(service.settings.defaultListLimit, 20);
  assert.equal(service.limits.maxTagLength, 32);
  config.notes.defaultListLimit = 3;
  assert.equal(service.settings.defaultListLimit, 3);
  assert.equal(service.config, config);
});

test('encodeStoreDocument validates notes and wraps them in the versioned document', () => {
  const config = makeConfig();
  const note = createNote({ title: 'Stored', body: 'body', tags: ['Work'] }, { id: 'n-enc00001', now: new Date('2026-12-16T10:00:00.000Z') });

  const document = encodeStoreDocument([note], config.notes);
  assert.equal(document.version, STORE_FORMAT_VERSION);
  assert.deepEqual(document.notes, [note]);
  assert.equal(document.version, 1);

  const decoded = decodeStoreDocument(JSON.parse(JSON.stringify(document)), config.notes, 'test.json');
  assert.deepEqual(decoded, [note]);

  assert.throws(
    () => encodeStoreDocument([{ ...note, title: '' }], config.notes),
    (error: unknown) => error instanceof StorageError && /Refusing to persist invalid note at index 0/.test(error.message),
  );
  assert.throws(
    () => encodeStoreDocument([note, null as never], config.notes),
    (error: unknown) => error instanceof StorageError && /index 1/.test(error.message),
  );
});

test('FileNoteStore persists documents with the shared format version', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kkkkmim-constants-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = join(dir, 'notes.json');
  const store = new FileNoteStore(filePath, makeConfig().notes);
  const note = createNote({ title: 'Persisted' }, { id: 'n-store001', now: new Date('2026-12-16T10:00:00.000Z') });
  await store.writeAll([note]);

  const raw = JSON.parse(await readFile(filePath, 'utf8')) as { version: number; notes: unknown[] };
  assert.equal(raw.version, STORE_FORMAT_VERSION);
  assert.equal(raw.notes.length, 1);
  assert.deepEqual(await store.readAll(), [note]);
});
