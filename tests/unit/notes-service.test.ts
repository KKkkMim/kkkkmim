import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotesService } from '../../src/core/notes-service.ts';
import { FIXED_NOW, MemoryStore, createTestService, makeConfig, makeNote } from '../fixtures.ts';
import { sampleNotes } from '../fixtures/sample-notes.ts';
import {
  assertRejectsCoded,
  expectValidation,
} from '../helpers/index.ts';

const NOW_ISO = FIXED_NOW.toISOString();

test('NotesService constructor validates options, store, config and hooks', () => {
  const store = new MemoryStore();
  const config = makeConfig();

  assert.throws(
    () => new NotesService(null as unknown as ConstructorParameters<typeof NotesService>[0]),
    expectValidation(/NotesService options must be an object/),
  );
  assert.throws(
    () =>
      new NotesService({
        store: {} as unknown as MemoryStore,
        config,
      }),
    expectValidation(/NotesService requires a store with readAll\(\) and writeAll\(\)/),
  );
  assert.throws(
    () =>
      new NotesService({
        store,
        config: null as unknown as ReturnType<typeof makeConfig>,
      }),
    expectValidation(/NotesService requires a resolved configuration/),
  );
  assert.throws(
    () =>
      new NotesService({
        store,
        config: { ...config, notes: null } as unknown as ReturnType<typeof makeConfig>,
      }),
    expectValidation(/NotesService requires a resolved configuration/),
  );
  assert.throws(
    () =>
      new NotesService({
        store,
        config: makeConfig({ notes: { maxTitleLength: 0 } }),
      }),
    expectValidation(/config\.notes\.maxTitleLength must be between 1 and 1000/),
  );
  assert.throws(
    () =>
      new NotesService({
        store,
        config: makeConfig({ notes: { maxListLimit: 1001 } }),
      }),
    expectValidation(/config\.notes\.maxListLimit must be between 1 and 1000/),
  );
  assert.throws(
    () =>
      new NotesService({
        store,
        config: makeConfig({ notes: { defaultListLimit: 201 } }),
      }),
    expectValidation(/config\.notes\.defaultListLimit must be between 1 and 200/),
  );
  assert.throws(
    () =>
      new NotesService({
        store,
        config,
        now: 'soon' as unknown as () => Date,
      }),
    expectValidation(/NotesService now must be a function/),
  );
  assert.throws(
    () =>
      new NotesService({
        store,
        config,
        generateId: 'id' as unknown as () => string,
      }),
    expectValidation(/NotesService generateId must be a function/),
  );

  const service = new NotesService({ store, config });
  assert.equal(service.storeLocation, 'memory://notes');
  assert.equal(service.settings.idPrefix, 'n');
  assert.equal(service.settings.maxListLimit, 200);
  assert.deepEqual(service.limits, {
    maxTitleLength: 120,
    maxBodyLength: 5000,
    maxTagLength: 32,
    maxTags: 10,
  });

  const anonymousStore = {
    readAll: async () => [],
    writeAll: async () => {},
  } as unknown as MemoryStore;
  const anonymous = new NotesService({ store: anonymousStore, config });
  assert.equal(anonymous.storeLocation, 'unknown');
});

test('add validates input before touching storage and persists one write', async () => {
  const store = new MemoryStore();
  const { service } = createTestService({ store });

  await assertRejectsCoded(
    service.add({ title: '   ' }),
    'VALIDATION_ERROR',
    /title must not be empty/,
  );
  assert.equal(store.reads, 0);
  assert.equal(store.writes, 0);

  const note = await service.add({ title: '  First  ', body: 'Hello', tags: ['Dev'] });
  assert.match(note.id, /^n-[0-9a-z]{8}$/);
  assert.equal(note.title, 'First');
  assert.equal(note.body, 'Hello');
  assert.deepEqual(note.tags, ['dev']);
  assert.equal(note.createdAt, NOW_ISO);
  assert.equal(note.updatedAt, NOW_ISO);
  assert.equal(store.reads, 1);
  assert.equal(store.writes, 1);
  assert.deepEqual(store.notes, [note]);
});

test('add retries colliding generated ids and reports generator failures', async () => {
  const existing = makeNote({ id: 'n-dup00001' });
  const store = new MemoryStore([existing]);
  let calls = 0;
  const { service } = createTestService({
    store,
    generateId: () => {
      calls += 1;
      return calls === 1 ? 'n-dup00001' : 'n-fresh001';
    },
  });

  const created = await service.add({ title: 'Fresh' });
  assert.equal(created.id, 'n-fresh001');
  assert.equal(calls, 2);
  assert.equal(store.writes, 1);

  const exhaustedStore = new MemoryStore([existing]);
  const exhausted = createTestService({
    store: exhaustedStore,
    generateId: () => 'n-dup00001',
  }).service;
  await assertRejectsCoded(
    exhausted.add({ title: 'Never' }),
    'STORAGE_ERROR',
    /Unable to generate a unique note id after 5 attempts/,
  );
  assert.equal(exhaustedStore.writes, 0);

  const invalidStore = new MemoryStore();
  const invalid = createTestService({
    store: invalidStore,
    generateId: () => '!',
  }).service;
  await assertRejectsCoded(
    invalid.add({ title: 'Never' }),
    'STORAGE_ERROR',
    /ID generator returned an invalid id/,
  );
  assert.equal(invalidStore.writes, 0);
});

test('list applies recency ordering, default limits and normalized tag filters', async () => {
  const { service } = createTestService({ notes: sampleNotes });
  const all = await service.list();
  assert.deepEqual(all.map((summary) => summary.id), ['n-alpha001', 'n-beta0002', 'n-gamma003']);
  assert.equal(all[0].preview, 'First release notes');

  const limited = await service.list({ limit: 1 });
  assert.deepEqual(limited.map((summary) => summary.id), ['n-alpha001']);

  const tagged = await service.list({ tag: '  DEV  ' });
  assert.deepEqual(tagged.map((summary) => summary.id), ['n-alpha001', 'n-beta0002']);

  const configured = createTestService({
    notes: sampleNotes,
    config: makeConfig({ notes: { defaultListLimit: 2 } }),
  }).service;
  assert.deepEqual((await configured.list()).map((summary) => summary.id), [
    'n-alpha001',
    'n-beta0002',
  ]);
});

test('list rejects malformed options, limits and tag filters', async () => {
  const { service } = createTestService({ notes: sampleNotes });
  await assertRejectsCoded(service.list(null as unknown as object), 'VALIDATION_ERROR', /list options must be an object/);
  await assertRejectsCoded(service.list({ limit: 0 }), 'VALIDATION_ERROR', /limit must be between 1 and 200/);
  await assertRejectsCoded(service.list({ limit: 201 }), 'VALIDATION_ERROR', /limit must be between 1 and 200/);
  await assertRejectsCoded(service.list({ limit: 2.5 }), 'VALIDATION_ERROR', /limit must be an integer/);
  await assertRejectsCoded(service.list({ tag: 'bad tag' }), 'VALIDATION_ERROR', /tag filter must not contain whitespace/);
  await assertRejectsCoded(
    service.list({ tag: 42 as unknown as string }),
    'VALIDATION_ERROR',
    /tag filter must be a string/,
  );
});

test('get resolves exact ids and unique prefixes and maps lookup failures', async () => {
  const { service } = createTestService({ notes: sampleNotes });
  assert.equal((await service.get('n-alpha001')).title, 'Alpha release');
  assert.equal((await service.get('n-gam')).id, 'n-gamma003');

  await assertRejectsCoded(service.get('n-missing'), 'NOT_FOUND', /No note matches "n-missing"/);
  await assertRejectsCoded(service.get(''), 'VALIDATION_ERROR', /note id must not be empty/);
  await assertRejectsCoded(service.get('x'.repeat(65)), 'VALIDATION_ERROR', /note id must be at most 64/);

  const ambiguous = [makeNote({ id: 'n-shared1' }), makeNote({ id: 'n-shared2' })];
  const ambiguousService = createTestService({ notes: ambiguous }).service;
  await assertRejectsCoded(ambiguousService.get('n-sha'), 'VALIDATION_ERROR', /ambiguous/);
});

test('search matches free text, combines tag options and honors sorting and limits', async () => {
  const { service } = createTestService({ notes: sampleNotes });

  assert.deepEqual(
    (await service.search('release')).map((summary) => summary.id),
    ['n-alpha001'],
  );
  assert.deepEqual(
    (await service.search('  PLAN  ')).map((summary) => summary.id),
    ['n-beta0002'],
  );
  assert.deepEqual(
    (await service.search('a', { tag: 'ops' })).map((summary) => summary.id),
    ['n-gamma003'],
  );
  assert.deepEqual(
    (await service.search('a', { tags: 'ops' })).map((summary) => summary.id),
    ['n-gamma003'],
  );
  assert.deepEqual(
    (await service.search('a', { tags: ['dev', 'release'] })).map((summary) => summary.id),
    ['n-alpha001', 'n-beta0002'],
  );
  assert.deepEqual(
    (await service.search('a', { tag: 'dev', tags: ['release'], tagMode: 'all' })).map(
      (summary) => summary.id,
    ),
    ['n-alpha001'],
  );
  assert.deepEqual(
    (await service.search('a', { tag: 'ops', tags: 'dev', tagMode: 'all' })),
    [],
  );
  assert.deepEqual(
    (await service.search('a', { tags: ['dev', 'ops'], limit: 2 })).map((summary) => summary.id),
    ['n-alpha001', 'n-beta0002'],
  );
  assert.deepEqual(
    (await service.search('a', { sort: 'id' })).map((summary) => summary.id),
    ['n-alpha001', 'n-beta0002', 'n-gamma003'],
  );
  assert.deepEqual(await service.search('zzz'), []);
});

test('search validates query, options, limits, tag mode and sort order', async () => {
  const { service } = createTestService({ notes: sampleNotes });
  await assertRejectsCoded(service.search('   '), 'VALIDATION_ERROR', /search query must not be empty/);
  await assertRejectsCoded(service.search(42 as unknown as string), 'VALIDATION_ERROR', /search query must be a string/);
  await assertRejectsCoded(
    service.search('x'.repeat(201)),
    'VALIDATION_ERROR',
    /search query must be at most 200 characters long/,
  );
  await assertRejectsCoded(
    service.search('x', null as unknown as object),
    'VALIDATION_ERROR',
    /search options must be an object/,
  );
  await assertRejectsCoded(
    service.search('x', { limit: 0 }),
    'VALIDATION_ERROR',
    /limit must be between 1 and 200/,
  );
  await assertRejectsCoded(
    service.search('x', { tags: ['bad tag'] }),
    'VALIDATION_ERROR',
    /tag filter\[0\] must not contain whitespace/,
  );
  await assertRejectsCoded(
    service.search('x', { tagMode: 'most' as unknown as 'any' }),
    'VALIDATION_ERROR',
    /tag mode must be one of: any, all/,
  );
  await assertRejectsCoded(
    service.search('x', { sort: 'newest' as unknown as 'recency' }),
    'VALIDATION_ERROR',
    /sort order must be one of: recency, title, id/,
  );
});

test('filter supports structured criteria with limits and rejects empty criteria', async () => {
  const { service } = createTestService({ notes: sampleNotes });

  assert.deepEqual(
    (await service.filter({ tags: 'dev' })).map((summary) => summary.id),
    ['n-alpha001', 'n-beta0002'],
  );
  assert.deepEqual(
    (await service.filter({ query: 'release' })).map((summary) => summary.id),
    ['n-alpha001'],
  );
  assert.deepEqual(
    (await service.filter({ tags: ['dev', 'release'], tagMode: 'all' })).map((summary) => summary.id),
    ['n-alpha001'],
  );
  assert.deepEqual(
    (await service.filter({ tags: 'dev' }, { limit: 1 })).map((summary) => summary.id),
    ['n-alpha001'],
  );
  await assertRejectsCoded(
    service.filter({}),
    'VALIDATION_ERROR',
    /filter criteria requires a query or at least one tag/,
  );
  await assertRejectsCoded(
    service.filter({ tags: 'dev', extra: 1 } as unknown as object),
    'VALIDATION_ERROR',
    /filter criteria has unknown key\(s\): extra/,
  );
  await assertRejectsCoded(
    service.filter({ tags: 'dev' }, null as unknown as object),
    'VALIDATION_ERROR',
    /filter options must be an object/,
  );
  await assertRejectsCoded(
    service.filter({ tags: 'dev' }, { limit: 500 }),
    'VALIDATION_ERROR',
    /limit must be between 1 and 200/,
  );
});

test('listTags aggregates tags through the store and validates options', async () => {
  const { service } = createTestService({ notes: sampleNotes });
  assert.deepEqual(await service.listTags(), [
    { tag: 'dev', count: 2 },
    { tag: 'ops', count: 1 },
    { tag: 'release', count: 1 },
  ]);
  assert.deepEqual(await service.listTags({ minCount: 2 }), [{ tag: 'dev', count: 2 }]);
  assert.deepEqual(await service.listTags({ limit: 1 }), [{ tag: 'dev', count: 2 }]);

  const empty = createTestService().service;
  assert.deepEqual(await empty.listTags(), []);

  await assertRejectsCoded(
    service.listTags(null as unknown as object),
    'VALIDATION_ERROR',
    /tag stats options must be an object/,
  );
  await assertRejectsCoded(
    service.listTags({ extra: 1 } as unknown as object),
    'VALIDATION_ERROR',
    /tag stats options has unknown key\(s\): extra/,
  );
  await assertRejectsCoded(
    service.listTags({ minCount: 0 }),
    'VALIDATION_ERROR',
    /minCount must be between 1 and 1000/,
  );
});

test('remove deletes one note atomically and avoids writes on failures', async () => {
  const store = new MemoryStore(sampleNotes);
  const { service } = createTestService({ store });

  await assertRejectsCoded(service.remove('n-missing'), 'NOT_FOUND', /No note matches/);
  assert.equal(store.writes, 0);

  await assertRejectsCoded(service.remove(''), 'VALIDATION_ERROR', /note id must not be empty/);
  assert.equal(store.writes, 0);

  const removed = await service.remove('n-bet');
  assert.equal(removed.id, 'n-beta0002');
  assert.equal(store.writes, 1);
  assert.deepEqual(store.notes.map((note) => note.id), ['n-alpha001', 'n-gamma003']);
});

test('batchRemove writes once, deduplicates targets and skips only in best-effort mode', async () => {
  const store = new MemoryStore(sampleNotes);
  const { service } = createTestService({ store });

  const noTargets = await service.batchRemove([]);
  assert.deepEqual(noTargets.removed, []);
  assert.equal(store.writes, 0);

  await assertRejectsCoded(
    service.batchRemove(['n-alpha001', 'n-missing']),
    'NOT_FOUND',
    /No note matches "n-missing"/,
  );
  assert.equal(store.writes, 0);

  const removed = await service.batchRemove(['n-alpha001', 'n-alp', 'n-gamma003']);
  assert.deepEqual(removed.removed.map((note) => note.id), ['n-alpha001', 'n-gamma003']);
  assert.deepEqual(removed.skipped, []);
  assert.equal(store.writes, 1);
  assert.deepEqual(store.notes.map((note) => note.id), ['n-beta0002']);

  const bestEffortStore = new MemoryStore(sampleNotes);
  const bestEffort = createTestService({ store: bestEffortStore }).service;
  const partial = await bestEffort.batchRemove(['n-alpha001', 'n-missing'], { mode: 'best-effort' });
  assert.deepEqual(partial.removed.map((note) => note.id), ['n-alpha001']);
  assert.deepEqual(partial.skipped, ['n-missing']);
  assert.equal(bestEffortStore.writes, 1);

  const noneStore = new MemoryStore(sampleNotes);
  const none = await createTestService({ store: noneStore }).service.batchRemove(['n-missing'], {
    mode: 'best-effort',
  });
  assert.deepEqual(none.removed, []);
  assert.deepEqual(none.skipped, ['n-missing']);
  assert.equal(noneStore.writes, 0);

  await assertRejectsCoded(
    bestEffort.batchRemove(['n-alpha001'], { mode: 'lenient' as unknown as 'strict' }),
    'VALIDATION_ERROR',
    /batch mode must be one of: strict, best-effort/,
  );
  await assertRejectsCoded(
    bestEffort.batchRemove(null as unknown as readonly string[]),
    'VALIDATION_ERROR',
    /batch targets must be an array of strings/,
  );
  await assertRejectsCoded(
    bestEffort.batchRemove(['n-alpha001'], null as unknown as object),
    'VALIDATION_ERROR',
    /batch options must be an object/,
  );
});

test('batchAddTags updates matching notes once and skips writes when nothing changes', async () => {
  const store = new MemoryStore(sampleNotes);
  const { service } = createTestService({ store });

  const added = await service.batchAddTags(['n-beta0002'], ['Ops']);
  assert.deepEqual(added.updated.map((note) => note.id), ['n-beta0002']);
  assert.deepEqual(added.updated[0].tags, ['dev', 'ops']);
  assert.equal(added.updated[0].updatedAt, NOW_ISO);
  assert.equal(store.writes, 1);

  const unchanged = await service.batchAddTags(['n-beta0002'], 'DEV');
  assert.deepEqual(unchanged.updated, []);
  assert.deepEqual(unchanged.unchanged, ['n-beta0002']);
  assert.equal(store.writes, 1);

  const empty = await service.batchAddTags([], 'ops');
  assert.deepEqual(empty.updated, []);
  assert.equal(store.writes, 1);

  await assertRejectsCoded(
    service.batchAddTags(['n-missing'], 'ops'),
    'NOT_FOUND',
    /No note matches "n-missing"/,
  );
  assert.equal(store.writes, 1);

  const skipped = await service.batchAddTags(['n-beta0002', 'n-missing'], 'ops', {
    mode: 'best-effort',
  });
  assert.deepEqual(skipped.unchanged, ['n-beta0002']);
  assert.deepEqual(skipped.skipped, ['n-missing']);
  assert.equal(store.writes, 1);
});

test('batchRemoveTags removes canonical tags and validates tag limits', async () => {
  const store = new MemoryStore(sampleNotes);
  const { service } = createTestService({ store });

  const removed = await service.batchRemoveTags(['n-alpha001'], ['RELEASE']);
  assert.deepEqual(removed.updated[0].tags, ['dev']);
  assert.equal(removed.updated[0].updatedAt, NOW_ISO);
  assert.equal(store.writes, 1);

  const unchanged = await service.batchRemoveTags(['n-alpha001'], 'release');
  assert.deepEqual(unchanged.unchanged, ['n-alpha001']);
  assert.equal(store.writes, 1);

  const tightStore = new MemoryStore(sampleNotes);
  const tight = createTestService({
    store: tightStore,
    config: makeConfig({ notes: { maxTags: 2 } }),
  }).service;
  await assertRejectsCoded(
    tight.batchAddTags(['n-alpha001'], 'ops'),
    'VALIDATION_ERROR',
    /exceeding the limit of 2/,
  );
  assert.equal(tightStore.writes, 0);

  await assertRejectsCoded(
    service.batchAddTags(['n-alpha001'], 'bad tag'),
    'VALIDATION_ERROR',
    /tag must not contain whitespace/,
  );
  await assertRejectsCoded(
    service.batchAddTags(['n-alpha001'], 'ops', { now: 'soon' as unknown as Date }),
    'VALIDATION_ERROR',
    /batch timestamp must be a valid Date/,
  );
  await assertRejectsCoded(
    service.batchAddTags(['n-alpha001'], 'ops', { mode: 'lenient' as unknown as 'strict' }),
    'VALIDATION_ERROR',
    /batch mode must be one of: strict, best-effort/,
  );
  await assertRejectsCoded(
    service.batchAddTags(['n-alpha001'], 'ops', null as unknown as object),
    'VALIDATION_ERROR',
    /batch options must be an object/,
  );
});

test('add uses configured id prefix and length and a supplied clock', async () => {
  const seen: Array<{ prefix: string; length: number }> = [];
  const config = makeConfig({ notes: { idPrefix: 'note', idLength: 6 } });
  const store = new MemoryStore();
  const { service } = createTestService({
    store,
    config,
    now: () => new Date('2026-06-01T08:30:00.000Z'),
    generateId: (options) => {
      seen.push({ ...options });
      return 'note-custom1';
    },
  });
  const note = await service.add({ title: 'Configured' });
  assert.deepEqual(seen, [{ prefix: 'note', length: 6 }]);
  assert.equal(note.id, 'note-custom1');
  assert.equal(note.createdAt, '2026-06-01T08:30:00.000Z');
  assert.equal(note.updatedAt, '2026-06-01T08:30:00.000Z');
});

test('store failures surface to callers unchanged', async () => {
  const failingStore = {
    readAll: async () => {
      throw new Error('disk offline');
    },
    writeAll: async () => {},
    describe: () => 'failing://notes',
  } as unknown as MemoryStore;
  const { service } = createTestService({ store: failingStore });
  await assert.rejects(service.list(), /disk offline/);
  await assert.rejects(service.get('n-0001'), /disk offline/);

  const readOnly = {
    readAll: async () => [],
    writeAll: async () => {
      throw new Error('read-only');
    },
    describe: () => 'readonly://notes',
  } as unknown as MemoryStore;
  const readOnlyService = createTestService({ store: readOnly }).service;
  await assert.rejects(readOnlyService.add({ title: 'Nope' }), /read-only/);
});
