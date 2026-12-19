import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterNotesByTag,
  resolveNote,
  searchNotes,
  sortByRecency,
  summarizeNotes,
} from '../../src/core/note-query.ts';
import { makeNote } from '../fixtures.ts';
import { sampleNotes } from '../fixtures/sample-notes.ts';
import { expectNotFound, expectValidation } from '../helpers/index.ts';

test('resolveNote returns exact matches, even when other ids share the prefix', () => {
  const short = makeNote({ id: 'n-abc' });
  const longer = makeNote({ id: 'n-abc123' });
  const notes = [longer, short];
  assert.equal(resolveNote(notes, 'n-abc'), short);
  assert.equal(resolveNote(notes, 'n-abc123'), longer);
});

test('resolveNote accepts a unique prefix and trims the query', () => {
  assert.equal(resolveNote(sampleNotes, ' n-alp ').id, 'n-alpha001');
  assert.equal(resolveNote(sampleNotes, 'n-bet').id, 'n-beta0002');
});

test('resolveNote reports missing ids and ambiguous prefixes', () => {
  assert.throws(
    () => resolveNote(sampleNotes, 'n-missing'),
    expectNotFound(/^No note matches "n-missing"$/),
  );

  const notes = [makeNote({ id: 'n-shared2' }), makeNote({ id: 'n-shared1' })];
  assert.throws(
    () => resolveNote(notes, 'n-sha'),
    expectValidation(/Note id prefix "n-sha" is ambiguous: n-shared1, n-shared2/),
  );
  try {
    resolveNote(notes, 'n-sha');
    assert.fail('expected ambiguity error');
  } catch (error) {
    assert.deepEqual((error as { details?: unknown }).details, {
      id: 'n-sha',
      matches: ['n-shared1', 'n-shared2'],
    });
  }
});

test('resolveNote validates its inputs', () => {
  assert.throws(() => resolveNote(sampleNotes, ''), expectValidation(/note id must not be empty/));
  assert.throws(() => resolveNote(sampleNotes, '   '), expectValidation(/note id must not be empty/));
  assert.throws(() => resolveNote(sampleNotes, 42), expectValidation(/note id must be a string/));
  assert.throws(
    () => resolveNote(sampleNotes, 'x'.repeat(65)),
    expectValidation(/note id must be at most 64 characters long/),
  );
  assert.throws(
    () => resolveNote(null as unknown as readonly ReturnType<typeof makeNote>[], 'n-alpha001'),
    expectValidation(/notes must be an array/),
  );
  assert.throws(
    () => resolveNote([makeNote({ id: 'x' })], 'x'),
    expectValidation(/notes\[0\]\.id must be at least 2 characters long/),
  );
  assert.throws(
    () => resolveNote([{ title: 'no id' } as unknown as ReturnType<typeof makeNote>], 'n-alpha001'),
    expectValidation(/notes\[0\]\.id must be a string/),
  );
});

test('sortByRecency orders by updatedAt, createdAt and id deterministically', () => {
  const sorted = sortByRecency(sampleNotes);
  assert.deepEqual(sorted.map((note) => note.id), ['n-alpha001', 'n-beta0002', 'n-gamma003']);

  const tied = [
    makeNote({ id: 'n-b', updatedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' }),
    makeNote({ id: 'n-c', updatedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' }),
    makeNote({ id: 'n-a', updatedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' }),
    makeNote({ id: 'n-z', updatedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-02T00:00:00.000Z' }),
  ];
  assert.deepEqual(sortByRecency(tied).map((note) => note.id), ['n-z', 'n-a', 'n-b', 'n-c']);
  assert.equal(sampleNotes[0].id, 'n-alpha001');
  assert.throws(() => sortByRecency('nope' as unknown as readonly ReturnType<typeof makeNote>[]), expectValidation(/notes must be an array/));
});

test('filterNotesByTag matches canonical tags exactly', () => {
  assert.deepEqual(
    filterNotesByTag(sampleNotes, 'dev').map((note) => note.id),
    ['n-alpha001', 'n-beta0002'],
  );
  assert.deepEqual(filterNotesByTag(sampleNotes, 'release').map((note) => note.id), ['n-alpha001']);
  assert.deepEqual(filterNotesByTag(sampleNotes, 'missing'), []);
  assert.deepEqual(filterNotesByTag(sampleNotes, ' dev '), []);
  assert.deepEqual(filterNotesByTag([], 'dev'), []);
  assert.throws(() => filterNotesByTag(sampleNotes, ''), expectValidation(/tag filter must not be empty/));
  assert.throws(
    () => filterNotesByTag(sampleNotes, 5 as unknown as string),
    expectValidation(/tag filter must be a string/),
  );
});

test('searchNotes matches free text after trimming the query', () => {
  assert.deepEqual(searchNotes(sampleNotes, 'release').map((note) => note.id), ['n-alpha001']);
  assert.deepEqual(searchNotes(sampleNotes, '  OPERATIONAL  ').map((note) => note.id), ['n-gamma003']);
  assert.deepEqual(searchNotes(sampleNotes, 'dev').map((note) => note.id), ['n-alpha001', 'n-beta0002']);
  assert.deepEqual(searchNotes(sampleNotes, 'zzz'), []);
  assert.throws(() => searchNotes(sampleNotes, '   '), expectValidation(/search query must not be empty/));
  assert.throws(() => searchNotes(sampleNotes, 9 as unknown as string), expectValidation(/search query must be a string/));
});

test('summarizeNotes maps notes to trimmed summaries without mutating inputs', () => {
  const summaries = summarizeNotes(sampleNotes);
  assert.equal(summaries.length, sampleNotes.length);
  assert.deepEqual(Object.keys(summaries[0]).sort(), [
    'createdAt',
    'id',
    'preview',
    'tags',
    'title',
    'updatedAt',
  ]);
  assert.equal(summaries[0].preview, 'First release notes');
  assert.deepEqual(summaries[0].tags, ['dev', 'release']);
  assert.equal('body' in summaries[0], false);
  assert.deepEqual(summarizeNotes([]), []);
  assert.throws(
    () => summarizeNotes('nope' as unknown as readonly ReturnType<typeof makeNote>[]),
    expectValidation(/notes must be an array/),
  );
});
