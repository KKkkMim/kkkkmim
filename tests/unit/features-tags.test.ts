import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectTagStats,
  filterNotesByTags,
  normalizeTagFilters,
} from '../../src/core/features/tags.ts';
import { DEFAULT_NOTE_LIMITS } from '../../src/core/models/note.ts';
import { makeNote } from '../fixtures.ts';
import { sampleNotes } from '../fixtures/sample-notes.ts';
import { expectValidation } from '../helpers/index.ts';

test('normalizeTagFilters accepts strings and lists and returns sorted canonical tags', () => {
  assert.deepEqual(normalizeTagFilters(undefined), []);
  assert.deepEqual(normalizeTagFilters(' Dev '), ['dev']);
  assert.deepEqual(normalizeTagFilters(['Beta', 'alpha', 'ALPHA']), ['alpha', 'beta']);
  assert.deepEqual(normalizeTagFilters([' e\u0301 ', '\u00c9']), ['\u00e9']);
  assert.deepEqual(normalizeTagFilters([], DEFAULT_NOTE_LIMITS), []);
  assert.deepEqual(normalizeTagFilters(['b', 'a']), ['a', 'b']);
});

test('normalizeTagFilters rejects invalid shapes, entries and oversized lists', () => {
  assert.throws(
    () => normalizeTagFilters(42),
    expectValidation(/tag filter must be a string or an array of strings/),
  );
  assert.throws(
    () => normalizeTagFilters({}),
    expectValidation(/tag filter must be a string or an array of strings/),
  );
  assert.throws(
    () => normalizeTagFilters(['ok', '']),
    expectValidation(/tag filter\[1\] must not be empty/),
  );
  assert.throws(
    () => normalizeTagFilters('two words'),
    expectValidation(/tag filter must not contain whitespace/),
  );
  const many = Array.from({ length: 51 }, (_, index) => `tag${index}`);
  assert.throws(
    () => normalizeTagFilters(many),
    expectValidation(/tag filter accepts at most 50 tags/),
  );
  assert.throws(
    () => normalizeTagFilters('dev', { ...DEFAULT_NOTE_LIMITS, maxTagLength: 2 }),
    expectValidation(/tag filter must be at most 2 characters long/),
  );
});

test('filterNotesByTags treats an empty filter set as matching nothing', () => {
  assert.deepEqual(filterNotesByTags(sampleNotes, undefined), []);
  assert.deepEqual(filterNotesByTags(sampleNotes, []), []);
  assert.deepEqual(filterNotesByTags([], 'dev'), []);
  assert.throws(
    () => filterNotesByTags(sampleNotes, ''),
    expectValidation(/tag filter must not be empty/),
  );
});

test('filterNotesByTags combines tags with any and all modes', () => {
  assert.deepEqual(
    filterNotesByTags(sampleNotes, 'dev').map((note) => note.id),
    ['n-alpha001', 'n-beta0002'],
  );
  assert.deepEqual(
    filterNotesByTags(sampleNotes, ['dev', 'release']).map((note) => note.id),
    ['n-alpha001', 'n-beta0002'],
  );
  assert.deepEqual(
    filterNotesByTags(sampleNotes, ['dev', 'release'], { mode: 'all' }).map((note) => note.id),
    ['n-alpha001'],
  );
  assert.deepEqual(
    filterNotesByTags(sampleNotes, 'DEV', { mode: 'all' }).map((note) => note.id),
    ['n-alpha001', 'n-beta0002'],
  );
  assert.deepEqual(filterNotesByTags(sampleNotes, 'ops', { mode: 'all' }).map((note) => note.id), ['n-gamma003']);
  assert.deepEqual(filterNotesByTags(sampleNotes, ['dev', 'ops'], { mode: 'all' }), []);
});

test('filterNotesByTags canonicalizes note tags when matching', () => {
  const notes = [
    makeNote({ id: 'n-1', tags: ['Dev'] }),
    makeNote({ id: 'n-2', tags: ['e\u0301'] }),
    makeNote({ id: 'n-3', tags: [] }),
  ];
  assert.deepEqual(filterNotesByTags(notes, 'dev').map((note) => note.id), ['n-1']);
  assert.deepEqual(filterNotesByTags(notes, '\u00c9').map((note) => note.id), ['n-2']);
});

test('filterNotesByTags validates options, mode and limits', () => {
  assert.throws(
    () => filterNotesByTags(sampleNotes, 'dev', null as unknown as object),
    expectValidation(/tag filter options must be an object/),
  );
  assert.throws(
    () => filterNotesByTags(sampleNotes, 'dev', { extra: true } as unknown as object),
    expectValidation(/tag filter options has unknown key\(s\): extra/),
  );
  assert.throws(
    () => filterNotesByTags(sampleNotes, 'dev', { mode: 'some' as unknown as 'any' }),
    expectValidation(/tag mode must be one of: any, all/),
  );
  assert.throws(
    () => filterNotesByTags(sampleNotes, 'dev', { limits: { ...DEFAULT_NOTE_LIMITS, maxTags: -1 } }),
    expectValidation(/maxTags must be between 0 and 100/),
  );
  assert.throws(
    () => filterNotesByTags('nope' as unknown as readonly ReturnType<typeof makeNote>[], 'dev'),
    expectValidation(/notes must be an array/),
  );
});

test('collectTagStats counts unique canonical tags per note and sorts deterministically', () => {
  const notes = [
    makeNote({ id: 'n-1', tags: ['dev', 'Dev', 'ops'] }),
    makeNote({ id: 'n-2', tags: ['dev', 'beta'] }),
    makeNote({ id: 'n-3', tags: ['ops', 'dev'] }),
    makeNote({ id: 'n-4', tags: ['e\u0301', '\u00c9', '   '] }),
    makeNote({ id: 'n-5', tags: ['zeta'] }),
  ];
  assert.deepEqual(collectTagStats(notes), [
    { tag: 'dev', count: 3 },
    { tag: 'ops', count: 2 },
    { tag: 'beta', count: 1 },
    { tag: 'zeta', count: 1 },
    { tag: '\u00e9', count: 1 },
  ]);
  assert.ok(Object.isFrozen(collectTagStats(notes)[0]));
});

test('collectTagStats honors minCount, limit and empty input', () => {
  assert.deepEqual(collectTagStats([]), []);
  assert.deepEqual(collectTagStats(sampleNotes), [
    { tag: 'dev', count: 2 },
    { tag: 'ops', count: 1 },
    { tag: 'release', count: 1 },
  ]);
  assert.deepEqual(collectTagStats(sampleNotes, { minCount: 2 }), [{ tag: 'dev', count: 2 }]);
  assert.deepEqual(collectTagStats(sampleNotes, { limit: 2 }), [
    { tag: 'dev', count: 2 },
    { tag: 'ops', count: 1 },
  ]);
  assert.deepEqual(collectTagStats(sampleNotes, { minCount: 2, limit: 1 }), [{ tag: 'dev', count: 2 }]);
  assert.deepEqual(collectTagStats(sampleNotes, { minCount: 5 }), []);
});

test('collectTagStats validates options and note collections', () => {
  assert.throws(
    () => collectTagStats(sampleNotes, null as unknown as object),
    expectValidation(/tag stats options must be an object/),
  );
  assert.throws(
    () => collectTagStats(sampleNotes, { extra: 1 } as unknown as object),
    expectValidation(/tag stats options has unknown key\(s\): extra/),
  );
  assert.throws(
    () => collectTagStats(sampleNotes, { minCount: 0 }),
    expectValidation(/minCount must be between 1 and 1000/),
  );
  assert.throws(
    () => collectTagStats(sampleNotes, { limit: 0 }),
    expectValidation(/tag stats limit must be between 1 and 1000/),
  );
  assert.throws(
    () => collectTagStats(sampleNotes, { limit: 1.5 }),
    expectValidation(/tag stats limit must be an integer/),
  );
  assert.throws(
    () => collectTagStats(null as unknown as readonly ReturnType<typeof makeNote>[]),
    expectValidation(/notes must be an array/),
  );
});
