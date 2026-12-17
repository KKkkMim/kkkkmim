import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundError, ValidationError } from '../src/core/errors.ts';
import type { Note } from '../src/core/models/note.ts';
import { createNote } from '../src/core/note.ts';
import { appendNote, collectNoteIds, removeNoteById } from '../src/core/note-collection.ts';
import {
  filterNotesByTag,
  resolveNote,
  searchNotes,
  sortByRecency,
  summarizeNotes,
} from '../src/core/note-query.ts';

const T0 = new Date('2026-12-16T10:00:00.000Z');
const T1 = new Date('2026-12-16T11:00:00.000Z');
const T2 = new Date('2026-12-16T12:00:00.000Z');

function makeNote(id: string, title: string, body: string, tags: readonly string[], now: Date): Note {
  return createNote({ title, body, tags }, { id, now });
}

test('sortByRecency orders by updatedAt, createdAt and id without mutating the input', () => {
  const older = makeNote('n-sort0001', 'Older', 'body', [], T0);
  const newer = makeNote('n-sort0002', 'Newer', 'body', [], T2);
  const middle = makeNote('n-sort0003', 'Middle', 'body', [], T1);
  const input = [older, newer, middle];

  const sorted = sortByRecency(input);
  assert.deepEqual(sorted.map((note) => note.id), ['n-sort0002', 'n-sort0003', 'n-sort0001']);
  assert.deepEqual(input.map((note) => note.id), ['n-sort0001', 'n-sort0002', 'n-sort0003']);
  assert.notEqual(sorted, input);
});

test('sortByRecency breaks equal timestamps by creation time and then id', () => {
  const sameTime = '2026-12-16T12:00:00.000Z';
  const base = { body: '', tags: [], updatedAt: sameTime };
  const b = createNote({ title: 'B' }, { id: 'n-tie0000b', now: T0 });
  const a = createNote({ title: 'A' }, { id: 'n-tie0000a', now: T0 });
  const later = createNote({ title: 'Later' }, { id: 'n-tie0000c', now: T1 });
  const pinned = [
    { ...b, ...base },
    { ...a, ...base },
    { ...later, updatedAt: sameTime, createdAt: T1.toISOString() },
  ] as Note[];

  assert.deepEqual(sortByRecency(pinned).map((note) => note.id), ['n-tie0000c', 'n-tie0000a', 'n-tie0000b']);
});

test('filterNotesByTag matches normalized tags only', () => {
  const notes = [
    makeNote('n-filter01', 'First', 'body', ['dev', 'ops'], T0),
    makeNote('n-filter02', 'Second', 'body', ['home'], T1),
  ];
  assert.deepEqual(filterNotesByTag(notes, 'dev').map((note) => note.id), ['n-filter01']);
  assert.deepEqual(filterNotesByTag(notes, 'DEV'), []);
  assert.deepEqual(filterNotesByTag(notes, 'missing'), []);
});

test('searchNotes matches title, body and tags case-insensitively', () => {
  const notes = [
    makeNote('n-search01', 'Release checklist', 'Run the tests', ['work'], T0),
    makeNote('n-search02', 'Grocery list', 'Milk and eggs', ['home'], T1),
  ];
  assert.deepEqual(searchNotes(notes, '  RELEASE ').map((note) => note.id), ['n-search01']);
  assert.deepEqual(searchNotes(notes, 'home').map((note) => note.id), ['n-search02']);
  assert.deepEqual(searchNotes(notes, 'nothing'), []);
});

test('summarizeNotes preserves order and collapses previews', () => {
  const notes = [
    makeNote('n-sum00001', 'First', 'alpha   beta', [], T0),
    makeNote('n-sum00002', 'Second', 'gamma', [], T1),
  ];
  const summaries = summarizeNotes(notes);
  assert.deepEqual(summaries.map((summary) => summary.id), ['n-sum00001', 'n-sum00002']);
  assert.equal(summaries[0].preview, 'alpha beta');
  assert.deepEqual(summaries[0].tags, []);
});

test('resolveNote supports exact ids, unique prefixes and reports failures', () => {
  const notes = [
    makeNote('n-res00001', 'One', '', [], T0),
    makeNote('n-res00002', 'Two', '', [], T1),
    makeNote('n-other001', 'Other', '', [], T2),
  ];
  assert.equal(resolveNote(notes, 'n-res00002').id, 'n-res00002');
  assert.equal(resolveNote(notes, 'n-oth').id, 'n-other001');
  assert.throws(() => resolveNote(notes, 'n-missing'), NotFoundError);
  assert.throws(
    () => resolveNote(notes, 'n-res'),
    (error: unknown) =>
      error instanceof ValidationError &&
      /ambiguous/.test(error.message) &&
      Array.isArray(error.details.matches) &&
      error.details.matches.length === 2,
  );
  assert.throws(() => resolveNote(notes, ''), /note id must not be empty/);
  assert.throws(() => resolveNote(notes, 'n'.repeat(65)), /at most 64 characters/);
});

test('note collection helpers are immutable and idempotent', () => {
  const first = makeNote('n-coll0001', 'First', '', [], T0);
  const second = makeNote('n-coll0002', 'Second', '', [], T1);
  const original: Note[] = [first];

  const appended = appendNote(original, second);
  assert.deepEqual(appended.map((note) => note.id), ['n-coll0001', 'n-coll0002']);
  assert.deepEqual(original.map((note) => note.id), ['n-coll0001']);

  const remaining = removeNoteById(appended, 'n-coll0001');
  assert.deepEqual(remaining.map((note) => note.id), ['n-coll0002']);
  assert.deepEqual(removeNoteById(remaining, 'n-missing00').map((note) => note.id), ['n-coll0002']);

  const ids = collectNoteIds(appended);
  assert.equal(ids instanceof Set, true);
  assert.equal(ids.has('n-coll0001'), true);
  assert.equal(ids.has('n-missing00'), false);
  assert.equal(ids.size, 2);
});
