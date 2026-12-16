import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageError, ValidationError } from '../src/core/errors.ts';
import type { Note } from '../src/core/note.ts';
import { createNote } from '../src/core/note.ts';
import { FileNoteStore, STORE_FORMAT_VERSION, decodeStoreDocument } from '../src/io/file-store.ts';

const NOW = new Date('2026-12-16T14:06:01.000Z');

function makeNote(id: string, title: string, body = 'body text'): Note {
  return createNote({ title, body, tags: ['work'] }, { id, now: NOW });
}

async function tempDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'kkkkmim-store-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('FileNoteStore validates its constructor input', () => {
  assert.throws(
    () => new FileNoteStore(''),
    (error: unknown) => error instanceof ValidationError && /filePath must be a non-empty string/.test(error.message),
  );
  assert.throws(() => new FileNoteStore('   '), /filePath must be a non-empty string/);
});

test('FileNoteStore returns an empty list when the notes file is missing', async (t) => {
  const dir = await tempDir(t);
  const store = new FileNoteStore(join(dir, 'nested', 'notes.json'));
  assert.deepEqual(await store.readAll(), []);
  assert.equal(store.describe(), join(dir, 'nested', 'notes.json'));
});

test('FileNoteStore creates directories and round-trips notes through disk', async (t) => {
  const dir = await tempDir(t);
  const filePath = join(dir, 'nested', 'data', 'notes.json');
  const store = new FileNoteStore(filePath);
  const notes = [makeNote('n-store001', 'First'), makeNote('n-store002', 'Second', 'second body')];

  await store.writeAll(notes);
  const raw = JSON.parse(await readFile(filePath, 'utf8')) as { version: number; notes: Note[] };
  assert.equal(raw.version, STORE_FORMAT_VERSION);
  assert.equal(raw.notes.length, 2);

  const loaded = await store.readAll();
  assert.deepEqual(loaded, notes);
  assert.equal(Object.isFrozen(loaded[0]), true);
});

test('FileNoteStore overwrites existing files with the latest snapshot', async (t) => {
  const dir = await tempDir(t);
  const filePath = join(dir, 'notes.json');
  const store = new FileNoteStore(filePath);
  const first = makeNote('n-store001', 'First');
  const second = makeNote('n-store002', 'Second');

  await store.writeAll([first, second]);
  await store.writeAll([second]);
  assert.deepEqual(await store.readAll(), [second]);
  await store.writeAll([]);
  assert.deepEqual(await store.readAll(), []);
});

test('decodeStoreDocument rejects malformed documents with StorageError', () => {
  const limits = { maxTitleLength: 120, maxBodyLength: 5000, maxTagLength: 32, maxTags: 10 };
  assert.throws(
    () => decodeStoreDocument([], limits, 'source'),
    (error: unknown) => error instanceof StorageError && /must contain a JSON object/.test(error.message),
  );
  assert.throws(
    () => decodeStoreDocument({ version: 99, notes: [] }, limits, 'source'),
    (error: unknown) => error instanceof StorageError && /unsupported version 99/.test(error.message),
  );
  assert.throws(
    () => decodeStoreDocument({ version: 1, notes: {} }, limits, 'source'),
    (error: unknown) => error instanceof StorageError && /"notes" array/.test(error.message),
  );
  const valid = makeNote('n-store001', 'First');
  assert.throws(
    () => decodeStoreDocument({ version: 1, notes: [{ ...valid, title: '' }] }, limits, 'source'),
    (error: unknown) => error instanceof StorageError && /invalid note at index 0/.test(error.message),
  );
  assert.throws(
    () => decodeStoreDocument({ version: 1, notes: [valid, valid] }, limits, 'source'),
    (error: unknown) => error instanceof StorageError && /duplicate note id "n-store001"/.test(error.message),
  );
  assert.deepEqual(decodeStoreDocument({ version: 1, notes: [valid] }, limits, 'source'), [valid]);
});

test('FileNoteStore reports corrupt files as StorageError', async (t) => {
  const dir = await tempDir(t);

  const invalidJson = join(dir, 'invalid.json');
  await writeFile(invalidJson, '{ definitely not json', 'utf8');
  await assert.rejects(
    new FileNoteStore(invalidJson).readAll(),
    (error: unknown) => error instanceof StorageError && /not valid JSON/.test(error.message),
  );

  const wrongVersion = join(dir, 'version.json');
  await writeFile(wrongVersion, JSON.stringify({ version: 2, notes: [] }), 'utf8');
  await assert.rejects(
    new FileNoteStore(wrongVersion).readAll(),
    (error: unknown) => error instanceof StorageError && /unsupported version 2/.test(error.message),
  );

  const duplicateIds = join(dir, 'duplicates.json');
  const note = makeNote('n-dup00001', 'Duplicate');
  await writeFile(duplicateIds, JSON.stringify({ version: 1, notes: [note, note] }), 'utf8');
  await assert.rejects(
    new FileNoteStore(duplicateIds).readAll(),
    (error: unknown) => error instanceof StorageError && /duplicate note id/.test(error.message),
  );
});

test('FileNoteStore refuses to persist invalid notes and keeps the old file intact', async (t) => {
  const dir = await tempDir(t);
  const filePath = join(dir, 'notes.json');
  const store = new FileNoteStore(filePath);
  const good = makeNote('n-good0001', 'Good');
  await store.writeAll([good]);

  const broken = { ...good, id: '!!' } as unknown as Note;
  await assert.rejects(
    store.writeAll([good, broken]),
    (error: unknown) => error instanceof StorageError && /invalid note at index 1/.test(error.message),
  );
  assert.deepEqual(await store.readAll(), [good]);

  await assert.rejects(
    store.writeAll('not-an-array' as unknown as Note[]),
    (error: unknown) => error instanceof StorageError && /notes must be an array/.test(error.message),
  );
});
