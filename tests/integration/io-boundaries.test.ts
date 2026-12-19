import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ERROR_CODES, StorageError } from '../../src/core/errors.ts';
import { NotesService } from '../../src/core/notes-service.ts';
import { loadConfig } from '../../src/io/config.ts';
import { FileNoteStore, STORE_FORMAT_VERSION } from '../../src/io/file-store.ts';
import type { FileStoreOptions } from '../../src/io/file-store.ts';
import { makeConfig, makeNote } from '../fixtures.ts';
import {
  assertCodedError,
  assertRejectsCoded,
  fixedClock,
  sequenceIdGenerator,
} from '../helpers/index.ts';

async function tempDir(t: { after: (fn: () => Promise<void>) => void }, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('notes persist through real config, file store and service boundaries', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-int-flow-');
  const overridePath = join(dir, 'user.json');
  await writeFile(overridePath, JSON.stringify({ notes: { defaultListLimit: 2 } }), 'utf8');
  const config = await loadConfig(overridePath);

  const dataDir = join(dir, 'data');
  const filePath = join(dataDir, 'notes.json');
  const store = new FileNoteStore(filePath, config.notes, { rootDir: dataDir });
  let tick = 0;
  const now = (): Date => new Date(Date.UTC(2026, 11, 20, 10, 0, tick++));
  const service = new NotesService({
    store,
    config,
    now,
    generateId: sequenceIdGenerator(['n-a1b2c3d4', 'n-b2c3d4e5', 'n-c3d4e5f6']),
  });

  const first = await service.add({
    title: 'First note',
    body: 'hello world',
    tags: ['Work', 'dev'],
  });
  assert.equal(first.id, 'n-a1b2c3d4');
  assert.deepEqual(first.tags, ['work', 'dev']);
  assert.equal(first.createdAt, first.updatedAt);
  assert.match(first.createdAt, /^2026-12-20T10:00:00\.000Z$/);

  const second = await service.add({
    title: 'Second note',
    body: 'release checklist',
    tags: ['work'],
  });
  const third = await service.add({
    title: 'Third note',
    body: 'café ÉCOLE',
    tags: ['ops'],
  });

  const defaultList = await service.list();
  assert.deepEqual(defaultList.map((item) => item.id), [third.id, second.id]);

  const fullList = await service.list({ limit: 5 });
  assert.deepEqual(fullList.map((item) => item.id), [third.id, second.id, first.id]);

  const tagged = await service.list({ tag: 'WORK', limit: 5 });
  assert.deepEqual(tagged.map((item) => item.id), [second.id, first.id]);

  const found = await service.search('release');
  assert.deepEqual(found.map((item) => item.id), [second.id]);

  const unicode = await service.search('CAFE\u0301');
  assert.deepEqual(unicode.map((item) => item.id), [third.id]);

  const prefixed = await service.get(first.id.slice(0, 7));
  assert.equal(prefixed.id, first.id);

  const tagStats = await service.listTags();
  assert.deepEqual(
    tagStats.map((entry) => [entry.tag, entry.count]),
    [['work', 2], ['dev', 1], ['ops', 1]],
  );

  const stored = JSON.parse(await readFile(filePath, 'utf8')) as {
    version: number;
    notes: Array<{ id: string; title: string; tags: string[]; body: string }>;
  };
  assert.equal(stored.version, STORE_FORMAT_VERSION);
  assert.equal(stored.notes.length, 3);
  assert.equal(stored.notes[0].id, first.id);
  assert.equal(stored.notes[0].title, 'First note');
  assert.deepEqual(stored.notes[0].tags, ['work', 'dev']);
  assert.equal(stored.notes[1].body, 'release checklist');
  assert.deepEqual(await readdir(dataDir), ['notes.json']);

  const freshStore = new FileNoteStore(filePath, config.notes, { rootDir: dataDir });
  const freshService = new NotesService({
    store: freshStore,
    config,
    now,
    generateId: sequenceIdGenerator(['n-d4e5f6a7']),
  });
  const reopened = await freshService.list({ limit: 10 });
  assert.deepEqual(reopened.map((item) => item.id), [third.id, second.id, first.id]);

  const removed = await freshService.remove(first.id);
  assert.equal(removed.id, first.id);
  const afterRemove = JSON.parse(await readFile(filePath, 'utf8')) as {
    notes: Array<{ id: string }>;
  };
  assert.deepEqual(afterRemove.notes.map((note) => note.id), [second.id, third.id]);

  await freshService.remove(second.id);
  await freshService.remove(third.id);
  assert.deepEqual(await freshService.list({ limit: 10 }), []);
  const emptied = JSON.parse(await readFile(filePath, 'utf8')) as {
    version: number;
    notes: unknown[];
  };
  assert.equal(emptied.version, STORE_FORMAT_VERSION);
  assert.deepEqual(emptied.notes, []);
});

test('missing store files read as empty and the first write creates nested directories', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-int-missing-');
  const target = join(dir, 'nested', 'deep', 'notes.json');
  const config = makeConfig();
  const store = new FileNoteStore(target, config.notes, { rootDir: dir });

  const result = await store.readAllResult();
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.value, []);
  assert.deepEqual(await store.readAll(), []);
  await assert.rejects(access(target));

  const service = new NotesService({
    store,
    config,
    now: fixedClock(new Date('2026-12-20T12:00:00.000Z')),
    generateId: sequenceIdGenerator(['n-00000001']),
  });
  const created = await service.add({ title: 'Nested note', body: 'created on first write' });
  assert.equal(created.id, 'n-00000001');

  await access(target);
  assert.deepEqual(await readdir(join(dir, 'nested', 'deep')), ['notes.json']);
  const stored = JSON.parse(await readFile(target, 'utf8')) as {
    version: number;
    notes: Array<{ title: string }>;
  };
  assert.equal(stored.version, STORE_FORMAT_VERSION);
  assert.equal(stored.notes[0].title, 'Nested note');

  const reopened = await new FileNoteStore(target, config.notes, { rootDir: dir }).readAll();
  assert.equal(reopened.length, 1);
  assert.equal(reopened[0].id, created.id);
});

test('corrupt or invalid stored documents fail with STORAGE_ERROR and are not overwritten', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-int-corrupt-');
  const target = join(dir, 'notes.json');
  const config = makeConfig();
  const store = new FileNoteStore(target, config.notes, { rootDir: dir });
  const service = new NotesService({
    store,
    config,
    now: fixedClock(new Date('2026-12-20T12:00:00.000Z')),
    generateId: sequenceIdGenerator(['n-00000001']),
  });

  await writeFile(target, '{ corrupt', 'utf8');
  const corrupt = await assertRejectsCoded(
    store.readAll(),
    ERROR_CODES.STORAGE_ERROR,
    /Notes file is not valid JSON/,
  );
  assert.ok(corrupt instanceof StorageError);
  await assertRejectsCoded(
    service.add({ title: 'Should not write', body: 'blocked' }),
    ERROR_CODES.STORAGE_ERROR,
  );
  assert.equal(await readFile(target, 'utf8'), '{ corrupt');

  await writeFile(target, JSON.stringify({ version: 99, notes: [] }), 'utf8');
  await assertRejectsCoded(
    store.readAll(),
    ERROR_CODES.STORAGE_ERROR,
    /unsupported version 99/,
  );

  const duplicate = makeNote({ id: 'n-00000001' });
  await writeFile(
    target,
    JSON.stringify({ version: STORE_FORMAT_VERSION, notes: [duplicate, duplicate] }),
    'utf8',
  );
  await assertRejectsCoded(
    store.readAll(),
    ERROR_CODES.STORAGE_ERROR,
    /duplicate note id "n-00000001"/,
  );

  await writeFile(
    target,
    JSON.stringify({ version: STORE_FORMAT_VERSION, notes: [{ id: 'bad', title: '' }] }),
    'utf8',
  );
  await assertRejectsCoded(
    store.readAll(),
    ERROR_CODES.STORAGE_ERROR,
    /contains an invalid note at index 0/,
  );

  const directoryTarget = join(dir, 'directory-target', 'notes.json');
  await mkdir(directoryTarget, { recursive: true });
  const directoryStore = new FileNoteStore(directoryTarget, config.notes, { rootDir: dir });
  await assertRejectsCoded(
    directoryStore.readAll(),
    ERROR_CODES.STORAGE_ERROR,
    /directory|EISDIR/i,
  );

  const bigPath = join(dir, 'big.json');
  await writeFile(
    bigPath,
    JSON.stringify({ version: STORE_FORMAT_VERSION, notes: [makeNote()] }),
    'utf8',
  );
  const smallStore = new FileNoteStore(bigPath, config.notes, { maxBytes: 32, rootDir: dir });
  const tooLarge = await assertRejectsCoded(
    smallStore.readAll(),
    ERROR_CODES.STORAGE_ERROR,
    /Notes file is too large/,
  );
  assert.equal(tooLarge.code, ERROR_CODES.STORAGE_ERROR);
});

test('store rejects unsafe paths and failed writes preserve existing content', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-int-writes-');
  const config = makeConfig();
  const target = join(dir, 'notes.json');

  assertCodedError(
    () => new FileNoteStore(join(dir, '..', 'escape.json'), config.notes, { rootDir: dir }),
    ERROR_CODES.VALIDATION_ERROR,
  );
  assertCodedError(
    () => new FileNoteStore(target, config.notes, { rootDir: '' }),
    ERROR_CODES.VALIDATION_ERROR,
  );
  assertCodedError(
    () => new FileNoteStore(target, config.notes, { maxBytes: 0 }),
    ERROR_CODES.VALIDATION_ERROR,
  );
  assertCodedError(
    () => new FileNoteStore(target, config.notes, { bogus: true } as unknown as FileStoreOptions),
    ERROR_CODES.VALIDATION_ERROR,
  );

  const store = new FileNoteStore(target, config.notes, { rootDir: dir });
  const service = new NotesService({
    store,
    config,
    now: fixedClock(new Date('2026-12-20T12:00:00.000Z')),
    generateId: sequenceIdGenerator(['n-00000001']),
  });
  await service.add({ title: 'Keep me', body: 'existing content', tags: ['ops'] });
  const snapshot = await readFile(target, 'utf8');

  const blocker = join(dir, 'blocker');
  await writeFile(blocker, 'not a directory', 'utf8');
  const blockedStore = new FileNoteStore(join(blocker, 'notes.json'), config.notes, { rootDir: dir });
  await assertRejectsCoded(blockedStore.writeAll([makeNote()]), ERROR_CODES.STORAGE_ERROR);
  const blockedResult = await blockedStore.writeAllResult([makeNote()]);
  assert.equal(blockedResult.ok, false);
  if (!blockedResult.ok) {
    assert.ok(blockedResult.error instanceof StorageError);
    assert.equal(blockedResult.error.code, ERROR_CODES.STORAGE_ERROR);
  }
  assert.equal(await readFile(blocker, 'utf8'), 'not a directory');

  const invalidPayload = await store.writeAllResult('not-an-array' as never);
  assert.equal(invalidPayload.ok, false);
  if (!invalidPayload.ok) {
    assert.match(invalidPayload.error.message, /notes must be an array/);
  }
  assert.equal(await readFile(target, 'utf8'), snapshot);

  await writeFile(join(dir, 'notes.json.999.dead.tmp'), '{ stray temp', 'utf8');
  const notes = await store.readAll();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'Keep me');
  const leftovers = (await readdir(dir)).filter(
    (name) => name.endsWith('.tmp') && name !== 'notes.json.999.dead.tmp',
  );
  assert.deepEqual(leftovers, []);
});

test('service failures leave the persisted store untouched', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-int-service-');
  const config = makeConfig({ notes: { maxTags: 2 } });
  const target = join(dir, 'notes.json');
  const store = new FileNoteStore(target, config.notes, { rootDir: dir });
  const service = new NotesService({
    store,
    config,
    now: fixedClock(new Date('2026-12-20T12:00:00.000Z')),
    generateId: sequenceIdGenerator(['n-00000001', 'n-00000002']),
  });

  const note = await service.add({ title: 'Existing', body: 'stable', tags: ['ops'] });
  const snapshot = await readFile(target, 'utf8');

  await assertRejectsCoded(
    service.add({ title: '   ', body: 'invalid title' }),
    ERROR_CODES.VALIDATION_ERROR,
  );
  await assertRejectsCoded(
    service.add({ title: 'Too many tags', body: 'x', tags: ['a', 'b', 'c'] }),
    ERROR_CODES.VALIDATION_ERROR,
  );
  await assertRejectsCoded(service.get('n-missing1'), ERROR_CODES.NOT_FOUND);
  await assertRejectsCoded(service.remove('n-missing1'), ERROR_CODES.NOT_FOUND);
  await assertRejectsCoded(service.batchRemove(['n-missing1']), ERROR_CODES.NOT_FOUND);

  const bestEffort = await service.batchRemove(['n-missing1'], { mode: 'best-effort' });
  assert.deepEqual(bestEffort.removed, []);
  assert.deepEqual(bestEffort.skipped, ['n-missing1']);
  assert.equal(bestEffort.notes.length, 1);
  assert.equal(bestEffort.notes[0].id, note.id);

  assert.equal(await readFile(target, 'utf8'), snapshot);
});
