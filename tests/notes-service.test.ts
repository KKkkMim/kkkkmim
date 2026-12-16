import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundError, StorageError, ValidationError } from '../src/core/errors.ts';
import type { Note } from '../src/core/note.ts';
import { createNote, validateNote } from '../src/core/note.ts';
import { NotesService, resolveNote } from '../src/core/notes-service.ts';
import { MemoryStore, makeConfig } from './fixtures.ts';

const T0 = new Date('2026-12-16T10:00:00.000Z');
const T1 = new Date('2026-12-16T11:00:00.000Z');
const T2 = new Date('2026-12-16T12:00:00.000Z');

function sequentialIds(ids: string[]): () => string {
  let index = 0;
  return () => {
    const id = ids[Math.min(index, ids.length - 1)];
    index += 1;
    return id;
  };
}

function makeService(options: { store?: MemoryStore; config?: ReturnType<typeof makeConfig>; now?: () => Date; ids?: string[] } = {}) {
  const store = options.store ?? new MemoryStore();
  const config = options.config ?? makeConfig();
  const now = options.now ?? (() => T0);
  let counter = 0;
  const generateId =
    options.ids === undefined
      ? (idOptions: { prefix: string; length: number }): string => {
          counter += 1;
          return `${idOptions.prefix || 'id'}-${String(counter).padStart(8, '0')}`;
        }
      : sequentialIds(options.ids);
  const service = new NotesService({ store, config, now, generateId });
  return { service, store, config };
}

function rawNote(id: string, overrides: Partial<Note> = {}): Note {
  return validateNote({
    id,
    title: `Title ${id}`,
    body: '',
    tags: [],
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
    ...overrides,
  });
}

test('NotesService validates constructor options', () => {
  const config = makeConfig();
  assert.throws(() => new NotesService(null as never), /options must be an object/);
  assert.throws(
    () => new NotesService({ store: {} as never, config }),
    /requires a store with readAll\(\) and writeAll\(\)/,
  );
  assert.throws(
    () => new NotesService({ store: new MemoryStore(), config: null as never }),
    /requires a resolved configuration/,
  );
});

test('add persists validated notes and returns the created note', async () => {
  const { service, store } = makeService({ ids: ['n-test0001'] });
  const note = await service.add({ title: '  First note ', body: 'hello', tags: ['Dev', 'DEV'] });
  assert.equal(note.id, 'n-test0001');
  assert.equal(note.title, 'First note');
  assert.equal(note.body, 'hello');
  assert.deepEqual([...note.tags], ['dev']);
  assert.equal(note.createdAt, '2026-12-16T10:00:00.000Z');
  assert.equal(store.writes, 1);
  assert.deepEqual(store.notes, [note]);

  await assert.rejects(service.add({ title: '   ' }), /title must not be empty/);
  assert.equal(store.writes, 1);
});

test('add retries when generated ids collide and fails after repeated collisions', async () => {
  const store = new MemoryStore([rawNote('n-dup00001')]);
  const { service } = makeService({ store, ids: ['n-dup00001', 'n-fresh001'] });
  const note = await service.add({ title: 'Retry' });
  assert.equal(note.id, 'n-fresh001');

  const stuckStore = new MemoryStore([rawNote('n-dup00001')]);
  const stuck = makeService({ store: stuckStore, ids: ['n-dup00001'] });
  await assert.rejects(
    stuck.service.add({ title: 'Never' }),
    (error: unknown) => error instanceof StorageError && /Unable to generate a unique note id/.test(error.message),
  );
  assert.equal(stuckStore.writes, 0);
});

test('list sorts by recency, applies defaults, limits and tag filters', async () => {
  const notes: Note[] = [
    rawNote('n-list0001', { title: 'Oldest', updatedAt: '2026-12-16T09:00:00.000Z', createdAt: '2026-12-16T09:00:00.000Z' }),
    rawNote('n-list0002', { title: 'Newest', updatedAt: '2026-12-16T12:00:00.000Z', createdAt: '2026-12-16T09:00:00.000Z', tags: ['dev'] }),
    rawNote('n-list0003', { title: 'Middle', updatedAt: '2026-12-16T10:00:00.000Z', tags: ['dev', 'ops'] }),
  ];
  const config = makeConfig();
  config.notes.defaultListLimit = 2;
  const { service } = makeService({ store: new MemoryStore(notes), config });

  const defaultList = await service.list();
  assert.deepEqual(defaultList.map((summary) => summary.id), ['n-list0002', 'n-list0003']);
  assert.equal(defaultList[0].createdAt, '2026-12-16T09:00:00.000Z');

  const all = await service.list({ limit: 10 });
  assert.deepEqual(all.map((summary) => summary.id), ['n-list0002', 'n-list0003', 'n-list0001']);

  const tagged = await service.list({ tag: ' DEV ' });
  assert.deepEqual(tagged.map((summary) => summary.id), ['n-list0002', 'n-list0003']);

  const one = await service.list({ limit: 1, tag: 'ops' });
  assert.deepEqual(one.map((summary) => summary.id), ['n-list0003']);

  await assert.rejects(service.list({ limit: 0 }), /limit must be between 1 and 200/);
  await assert.rejects(service.list({ limit: 201 }), /limit must be between 1 and 200/);
  await assert.rejects(service.list({ limit: 1.5 }), /limit must be an integer/);
  await assert.rejects(service.list(null as never), /list options must be an object/);
  await assert.rejects(service.list({ tag: 'has space' }), /must not contain whitespace/);
});

test('resolveNote handles exact ids, unique prefixes, missing and ambiguous ids', () => {
  const notes = [rawNote('note-abc'), rawNote('note-abd'), rawNote('other-1')];
  assert.equal(resolveNote(notes, 'note-abc').id, 'note-abc');
  assert.equal(resolveNote(notes, 'other').id, 'other-1');
  assert.equal(resolveNote(notes, notes[0].id).id, 'note-abc');
  assert.throws(() => resolveNote(notes, 'note-abcde'), NotFoundError);
});

test('resolveNote reports missing and ambiguous prefixes', () => {
  const notes = [rawNote('note-abc'), rawNote('note-abd')];
  assert.throws(
    () => resolveNote(notes, 'note-ab'),
    (error: unknown) =>
      error instanceof ValidationError &&
      /ambiguous/.test(error.message) &&
      error.details.matches instanceof Array &&
      error.details.matches.length === 2,
  );
  assert.throws(
    () => resolveNote(notes, 'missing'),
    (error: unknown) => error instanceof NotFoundError && /No note matches "missing"/.test(error.message),
  );
  assert.throws(() => resolveNote(notes, ''), /note id must not be empty/);
  assert.throws(() => resolveNote(notes, 'n'.repeat(65)), /at most 64 characters/);
});

test('show returns the full note and remove deletes exactly one note', async () => {
  const first = createNote({ title: 'First', body: 'Body' }, { id: 'n-show0001', now: T0 });
  const second = createNote({ title: 'Second' }, { id: 'n-other002', now: T1 });
  const store = new MemoryStore([first, second]);
  const { service } = makeService({ store });

  const shown = await service.get('n-show');
  assert.equal(shown.id, 'n-show0001');

  const removed = await service.remove('n-other002');
  assert.equal(removed.id, 'n-other002');
  assert.deepEqual(store.notes.map((note) => note.id), ['n-show0001']);
  assert.equal(store.writes, 1);

  await assert.rejects(service.get('n-other002'), NotFoundError);
  await assert.rejects(service.remove('n-other002'), NotFoundError);
  assert.equal(store.writes, 1);
});

test('search matches notes case-insensitively and validates the query', async () => {
  const first = createNote({ title: 'Release checklist', body: 'Run tests' }, { id: 'n-find0001', now: T0 });
  const second = createNote({ title: 'Grocery list', body: 'Milk and eggs', tags: ['home'] }, { id: 'n-find0002', now: T1 });
  const third = createNote({ title: 'Deploy notes', body: 'Check the release pipeline' }, { id: 'n-find0003', now: T2 });
  const { service } = makeService({ store: new MemoryStore([first, second, third]) });

  const results = await service.search('  RELEASE ');
  assert.deepEqual(results.map((summary) => summary.id), ['n-find0003', 'n-find0001']);

  const limited = await service.search('release', { limit: 1 });
  assert.deepEqual(limited.map((summary) => summary.id), ['n-find0003']);

  const tagMatch = await service.search('home');
  assert.deepEqual(tagMatch.map((summary) => summary.id), ['n-find0002']);

  assert.deepEqual(await service.search('nothing-matches'), []);
  await assert.rejects(service.search('   '), /search query must not be empty/);
  await assert.rejects(service.search('x', { limit: 0 }), /limit must be between 1 and 200/);
  await assert.rejects(service.search('x', null as never), /search options must be an object/);
});

test('service exposes configured limits and store location', () => {
  const { service } = makeService();
  assert.equal(service.limits.maxTitleLength, 120);
  assert.equal(service.storeLocation, 'memory://notes');
});
