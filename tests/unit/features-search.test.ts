import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterNotes,
  normalizeFilterCriteria,
  sortNotes,
} from '../../src/core/features/search.ts';
import { makeNote } from '../fixtures.ts';
import { sampleNotes } from '../fixtures/sample-notes.ts';
import { expectValidation } from '../helpers/index.ts';

test('normalizeFilterCriteria canonicalizes query, tags, mode and sort', () => {
  assert.deepEqual(normalizeFilterCriteria({ query: '  release  ' }), {
    query: 'release',
    tags: [],
    tagMode: 'any',
    sort: 'recency',
  });
  assert.deepEqual(normalizeFilterCriteria({ tags: ['Beta', 'dev', 'DEV'] }), {
    query: '',
    tags: ['beta', 'dev'],
    tagMode: 'any',
    sort: 'recency',
  });
  assert.deepEqual(normalizeFilterCriteria({ query: '  ', tags: 'Dev', tagMode: 'all', sort: 'title' }), {
    query: '',
    tags: ['dev'],
    tagMode: 'all',
    sort: 'title',
  });
  const normalized = normalizeFilterCriteria({ query: 'x' });
  assert.ok(Object.isFrozen(normalized));
  assert.ok(Object.isFrozen(normalized.tags));
});

test('normalizeFilterCriteria requires at least one criterion', () => {
  assert.throws(
    () => normalizeFilterCriteria({}),
    expectValidation(/filter criteria requires a query or at least one tag/),
  );
  assert.throws(
    () => normalizeFilterCriteria({ query: '   ', tags: [] }),
    expectValidation(/filter criteria requires a query or at least one tag/),
  );
  try {
    normalizeFilterCriteria({});
    assert.fail('expected error');
  } catch (error) {
    assert.equal((error as { details?: { received?: string } }).details?.received, 'no query and no tags');
  }
});

test('normalizeFilterCriteria rejects malformed criteria fields', () => {
  assert.throws(
    () => normalizeFilterCriteria(null),
    expectValidation(/filter criteria must be an object/),
  );
  assert.throws(
    () => normalizeFilterCriteria({ query: 'x', extra: 1 }),
    expectValidation(/filter criteria has unknown key\(s\): extra/),
  );
  assert.throws(
    () => normalizeFilterCriteria({ query: 42 }),
    expectValidation(/search query must be a string/),
  );
  assert.throws(
    () => normalizeFilterCriteria({ query: 'x'.repeat(201) }),
    expectValidation(/search query must be at most 200 characters long/),
  );
  assert.throws(
    () => normalizeFilterCriteria({ query: 'x', tagMode: 'most' }),
    expectValidation(/tag mode must be one of: any, all/),
  );
  assert.throws(
    () => normalizeFilterCriteria({ query: 'x', sort: 'newest' }),
    expectValidation(/sort order must be one of: recency, title, id/),
  );
  assert.throws(
    () => normalizeFilterCriteria({ tags: ['bad tag'] }),
    expectValidation(/tag filter\[0\] must not contain whitespace/),
  );
  assert.throws(
    () => normalizeFilterCriteria({ tags: [1] }),
    expectValidation(/tag filter\[0\] must be a string/),
  );
});

test('sortNotes orders by recency, title and id with deterministic tie-breakers', () => {
  assert.deepEqual(sortNotes(sampleNotes, 'recency').map((note) => note.id), [
    'n-alpha001',
    'n-beta0002',
    'n-gamma003',
  ]);
  assert.deepEqual(sortNotes(sampleNotes, 'id').map((note) => note.id), [
    'n-alpha001',
    'n-beta0002',
    'n-gamma003',
  ]);
  assert.deepEqual(sortNotes(sampleNotes, 'title').map((note) => note.id), [
    'n-alpha001',
    'n-beta0002',
    'n-gamma003',
  ]);

  const notes = [
    makeNote({ id: 'n-2', title: 'beta', updatedAt: '2026-01-02T00:00:00.000Z' }),
    makeNote({ id: 'n-1', title: 'Alpha', updatedAt: '2026-01-01T00:00:00.000Z' }),
    makeNote({ id: 'n-3', title: 'BETA', updatedAt: '2026-01-03T00:00:00.000Z' }),
  ];
  assert.deepEqual(sortNotes(notes, 'title').map((note) => note.id), ['n-1', 'n-3', 'n-2']);
  assert.deepEqual(sortNotes(notes, 'id').map((note) => note.id), ['n-1', 'n-2', 'n-3']);
  assert.deepEqual(sortNotes(notes).map((note) => note.id), ['n-3', 'n-2', 'n-1']);
  assert.equal(notes[0].id, 'n-2');
});

test('sortNotes validates sort order and note lists', () => {
  assert.throws(
    () => sortNotes(sampleNotes, 'newest' as unknown as 'recency'),
    expectValidation(/sort order must be one of: recency, title, id/),
  );
  assert.throws(
    () => sortNotes(sampleNotes, 5 as unknown as 'recency'),
    expectValidation(/sort order must be a string/),
  );
  assert.throws(
    () => sortNotes('nope' as unknown as readonly ReturnType<typeof makeNote>[]),
    expectValidation(/notes must be an array/),
  );
});

test('filterNotes combines free-text query with tag filters', () => {
  assert.deepEqual(filterNotes(sampleNotes, { query: 'release' }).map((note) => note.id), [
    'n-alpha001',
  ]);
  assert.deepEqual(filterNotes(sampleNotes, { query: 'beta' }).map((note) => note.id), [
    'n-beta0002',
  ]);
  assert.deepEqual(
    filterNotes(sampleNotes, { query: 'notes', tags: ['dev'] }).map((note) => note.id),
    ['n-alpha001'],
  );
  assert.deepEqual(
    filterNotes(sampleNotes, { tags: ['dev', 'release'], tagMode: 'all' }).map((note) => note.id),
    ['n-alpha001'],
  );
  assert.deepEqual(
    filterNotes(sampleNotes, { query: '   ', tags: 'ops' }).map((note) => note.id),
    ['n-gamma003'],
  );
  assert.deepEqual(filterNotes(sampleNotes, { query: 'zzz' }), []);
});

test('filterNotes applies the requested ordering after filtering', () => {
  assert.deepEqual(
    filterNotes(sampleNotes, { tags: ['dev', 'ops'], sort: 'id' }).map((note) => note.id),
    ['n-alpha001', 'n-beta0002', 'n-gamma003'],
  );
  const titleOrder = filterNotes(sampleNotes, { tags: 'dev', sort: 'title' }).map((note) => note.id);
  assert.deepEqual(titleOrder, ['n-alpha001', 'n-beta0002']);
  const unsorted = [...sampleNotes].reverse();
  assert.deepEqual(
    filterNotes(unsorted, { query: 'a', sort: 'recency' }).map((note) => note.id),
    ['n-alpha001', 'n-beta0002', 'n-gamma003'],
  );
  assert.equal(unsorted[0].id, 'n-gamma003');
});

test('filterNotes validates options and rejects empty criteria', () => {
  assert.throws(
    () => filterNotes(sampleNotes, {}),
    expectValidation(/filter criteria requires a query or at least one tag/),
  );
  assert.throws(
    () => filterNotes(sampleNotes, { query: 'x' }, null as unknown as object),
    expectValidation(/filter notes options must be an object/),
  );
  assert.throws(
    () => filterNotes(sampleNotes, { query: 'x' }, { extra: 1 } as unknown as { limits?: never }),
    expectValidation(/filter notes options has unknown key\(s\): extra/),
  );
  assert.throws(
    () => filterNotes(sampleNotes, { query: 'x' }, { limits: { maxTitleLength: 0 } as never }),
    expectValidation(/maxTitleLength must be between 1 and 1000/),
  );
  assert.throws(
    () => filterNotes(null as unknown as readonly ReturnType<typeof makeNote>[], { query: 'x' }),
    expectValidation(/notes must be an array/),
  );
});
