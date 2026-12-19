import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addTagsToNotes,
  removeNotesByIds,
  removeTagsFromNotes,
  requireBatchTags,
  requireBatchTargets,
} from '../../src/core/features/batch.ts';
import { DEFAULT_NOTE_LIMITS } from '../../src/core/models/note.ts';
import { makeNote } from '../fixtures.ts';
import { sampleNotes } from '../fixtures/sample-notes.ts';
import { expectNotFound, expectValidation } from '../helpers/index.ts';

const NOW = new Date('2026-12-19T12:00:00.000Z');
const NOW_ISO = '2026-12-19T12:00:00.000Z';
const OLDER = new Date('2025-01-01T00:00:00.000Z');

function noteIds(notes: readonly { id: string }[]): string[] {
  return notes.map((note) => note.id);
}

test('requireBatchTargets trims entries and rejects malformed lists', () => {
  assert.deepEqual(requireBatchTargets([]), []);
  assert.deepEqual(requireBatchTargets([' n-alpha001 ', 'n-beta0002']), ['n-alpha001', 'n-beta0002']);

  assert.throws(
    () => requireBatchTargets('n-alpha001'),
    expectValidation(/batch targets must be an array of strings/),
  );
  assert.throws(() => requireBatchTargets([42]), expectValidation(/batch targets\[0\] must be a string/));
  assert.throws(() => requireBatchTargets(['   ']), expectValidation(/batch targets\[0\] must not be empty/));
  assert.throws(
    () => requireBatchTargets(['x'.repeat(65)]),
    expectValidation(/batch targets\[0\] must be at most 64 characters long/),
  );
  const tooMany = Array.from({ length: 501 }, (_, index) => `n-${index}`);
  assert.throws(() => requireBatchTargets(tooMany), expectValidation(/accepts at most 500 entries/));
  assert.throws(
    () => requireBatchTargets([''], 'remove targets'),
    expectValidation(/remove targets\[0\] must not be empty/),
  );
  assert.throws(() => requireBatchTargets(null), expectValidation(/must be an array of strings/));
});

test('requireBatchTags canonicalizes, deduplicates and bounds tag sets', () => {
  assert.deepEqual(requireBatchTags(' Dev '), ['dev']);
  assert.deepEqual(requireBatchTags(['Beta', 'alpha', 'ALPHA']), ['alpha', 'beta']);
  assert.deepEqual(requireBatchTags(['e\u0301', '\u00c9']), ['\u00e9']);
  assert.deepEqual(requireBatchTags([], DEFAULT_NOTE_LIMITS), []);

  assert.throws(() => requireBatchTags(42), expectValidation(/tag must be a string or an array of strings/));
  assert.throws(() => requireBatchTags(['ok', 'bad tag']), expectValidation(/tag\[1\] must not contain whitespace/));
  assert.throws(() => requireBatchTags(['', 'ok']), expectValidation(/tag\[0\] must not be empty/));
  assert.throws(
    () => requireBatchTags('dev', { ...DEFAULT_NOTE_LIMITS, maxTagLength: 2 }),
    expectValidation(/tag must be at most 2 characters long/),
  );
  assert.throws(
    () => requireBatchTags(['a', 'b', 'c'], { ...DEFAULT_NOTE_LIMITS, maxTags: 2 }),
    expectValidation(/batch operation accepts at most 2 unique tag\(s\)/),
  );
  assert.throws(
    () => requireBatchTags(['dev'], { ...DEFAULT_NOTE_LIMITS, maxTags: -1 }),
    expectValidation(/maxTags must be between 0 and 100/),
  );
});

test('removeNotesByIds returns a frozen no-op result for empty targets', () => {
  const result = removeNotesByIds(sampleNotes, []);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.skipped, []);
  assert.deepEqual(noteIds(result.notes), noteIds(sampleNotes));
  assert.notEqual(result.notes, sampleNotes);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.notes));
  assert.ok(Object.isFrozen(result.removed));
  assert.ok(Object.isFrozen(result.skipped));
});

test('removeNotesByIds removes targets once and preserves remaining order', () => {
  const result = removeNotesByIds(sampleNotes, ['n-alpha001', 'n-alp', ' n-gamma003 ']);
  assert.deepEqual(noteIds(result.removed), ['n-alpha001', 'n-gamma003']);
  assert.deepEqual(noteIds(result.notes), ['n-beta0002']);
  assert.deepEqual(result.skipped, []);
  assert.equal(sampleNotes.length, 3);
});

test('removeNotesByIds strict mode fails atomically on missing or ambiguous targets', () => {
  assert.throws(
    () => removeNotesByIds(sampleNotes, ['n-alpha001', 'n-missing']),
    expectNotFound(/^No note matches "n-missing"$/),
  );

  const ambiguous = [makeNote({ id: 'n-shared1' }), makeNote({ id: 'n-shared2' })];
  assert.throws(
    () => removeNotesByIds(ambiguous, ['n-sha']),
    expectValidation(/ambiguous/),
  );
  assert.throws(
    () => removeNotesByIds(sampleNotes, ['n-alpha001'], { mode: 'lenient' as unknown as 'strict' }),
    expectValidation(/batch mode must be one of: strict, best-effort/),
  );
});

test('removeNotesByIds best-effort skips missing targets but rejects ambiguity', () => {
  const result = removeNotesByIds(
    sampleNotes,
    ['n-alpha001', 'n-missing', 'n-alp'],
    { mode: 'best-effort' },
  );
  assert.deepEqual(noteIds(result.removed), ['n-alpha001']);
  assert.deepEqual(result.skipped, ['n-missing']);
  assert.deepEqual(noteIds(result.notes), ['n-beta0002', 'n-gamma003']);

  const ambiguous = [makeNote({ id: 'n-shared1' }), makeNote({ id: 'n-shared2' })];
  assert.throws(
    () => removeNotesByIds(ambiguous, ['n-sha', 'n-missing'], { mode: 'best-effort' }),
    expectValidation(/ambiguous/),
  );

  const noneFound = removeNotesByIds(sampleNotes, ['n-x', 'n-y'], { mode: 'best-effort' });
  assert.deepEqual(noneFound.skipped, ['n-x', 'n-y']);
  assert.deepEqual(noteIds(noneFound.notes), noteIds(sampleNotes));
});

test('removeNotesByIds validates options and inputs', () => {
  assert.throws(
    () => removeNotesByIds(sampleNotes, ['n-alpha001'], null as unknown as object),
    expectValidation(/batch options must be an object/),
  );
  assert.throws(
    () => removeNotesByIds(sampleNotes, ['n-alpha001'], { extra: 1 } as unknown as object),
    expectValidation(/batch options has unknown key\(s\): extra/),
  );
  assert.throws(
    () => removeNotesByIds(sampleNotes, 'n-alpha001' as unknown as readonly string[]),
    expectValidation(/batch targets must be an array of strings/),
  );
  assert.throws(
    () => removeNotesByIds(null as unknown as readonly ReturnType<typeof makeNote>[], []),
    expectValidation(/notes must be an array/),
  );
});

test('addTagsToNotes appends canonical additions and returns updated notes', () => {
  const beta = sampleNotes[1];
  const result = addTagsToNotes(sampleNotes, ['n-beta0002'], ['Ops', 'release', 'OPS'], { now: NOW });
  assert.deepEqual(result.updated, [
    { ...beta, tags: ['dev', 'ops', 'release'], updatedAt: NOW_ISO },
  ]);
  assert.deepEqual(result.unchanged, []);
  assert.deepEqual(result.skipped, []);
  assert.deepEqual(noteIds(result.notes), noteIds(sampleNotes));
  assert.equal(result.notes[0], sampleNotes[0]);
  assert.equal(result.notes[1].updatedAt, NOW_ISO);
  assert.ok(Object.isFrozen(result.notes[1].tags));
  assert.equal(sampleNotes[1].tags.length, 1);
});

test('addTagsToNotes reports notes that already carry every tag as unchanged', () => {
  const result = addTagsToNotes(sampleNotes, ['n-beta0002', 'n-bet'], ['DEV'], { now: NOW });
  assert.deepEqual(result.updated, []);
  assert.deepEqual(result.unchanged, ['n-beta0002']);
  assert.deepEqual(noteIds(result.notes), noteIds(sampleNotes));

  const mixed = addTagsToNotes(sampleNotes, ['n-beta0002', 'n-gamma003'], ['dev', 'ops'], { now: NOW });
  assert.deepEqual(noteIds(mixed.updated), ['n-beta0002', 'n-gamma003']);
  assert.deepEqual(mixed.updated[0].tags, ['dev', 'ops']);
  assert.deepEqual(mixed.updated[1].tags, ['ops', 'dev']);
  assert.deepEqual(mixed.unchanged, []);
});

test('addTagsToNotes keeps updatedAt monotonic when the clock is older', () => {
  const result = addTagsToNotes(sampleNotes, ['n-beta0002'], ['ops'], { now: OLDER });
  assert.equal(result.updated.length, 1);
  assert.equal(result.updated[0].updatedAt, sampleNotes[1].updatedAt);
  assert.deepEqual(result.updated[0].tags, ['dev', 'ops']);
});

test('removeTagsFromNotes removes canonical tags and leaves others untouched', () => {
  const note = makeNote({ id: 'n-cased001', tags: ['Dev', 'ops', 'Release'] });
  const result = removeTagsFromNotes([note], ['n-cased001'], ['DEV', 'release'], { now: NOW });
  const updated = result.notes[0];
  assert.deepEqual(updated.tags, ['ops']);
  assert.equal(updated.updatedAt, NOW_ISO);
  assert.deepEqual(noteIds(result.updated), ['n-cased001']);
  assert.deepEqual(result.unchanged, []);
  assert.deepEqual(note.tags, ['Dev', 'ops', 'Release']);

  const noMatch = removeTagsFromNotes(sampleNotes, ['n-alpha001'], 'zeta', { now: NOW });
  assert.deepEqual(noMatch.updated, []);
  assert.deepEqual(noMatch.unchanged, ['n-alpha001']);
});

test('tag batches handle best-effort missing targets and empty no-ops', () => {
  const bestEffort = addTagsToNotes(sampleNotes, ['n-beta0002', 'n-missing'], 'ops', {
    now: NOW,
    mode: 'best-effort',
  });
  assert.deepEqual(noteIds(bestEffort.updated), ['n-beta0002']);
  assert.deepEqual(bestEffort.skipped, ['n-missing']);

  const strictMissing = () => addTagsToNotes(sampleNotes, ['n-beta0002', 'n-missing'], 'ops', { now: NOW });
  assert.throws(strictMissing, expectNotFound(/No note matches "n-missing"/));

  assert.deepEqual(addTagsToNotes(sampleNotes, [], 'ops', { now: NOW }).updated, []);
  assert.deepEqual(addTagsToNotes(sampleNotes, ['n-beta0002'], [], { now: NOW }).updated, []);
  assert.deepEqual(
    removeTagsFromNotes(sampleNotes, [], [], { now: NOW }),
    { notes: [...sampleNotes], updated: [], unchanged: [], skipped: [] },
  );
});

test('tag batches reject updates that exceed maxTags before returning', () => {
  const limits = { ...DEFAULT_NOTE_LIMITS, maxTags: 2 };
  assert.throws(
    () => addTagsToNotes(sampleNotes, ['n-alpha001'], ['ops'], { now: NOW, limits }),
    expectValidation(/note "n-alpha001" would have 3 tag\(s\), exceeding the limit of 2/),
  );
  const note = makeNote({ id: 'n-full0001', tags: ['a', 'b'] });
  assert.throws(
    () => addTagsToNotes([note], ['n-full0001'], 'c', { now: NOW, limits }),
    expectValidation(/exceeding the limit of 2/),
  );
});

test('tag batches validate timestamps, limits, modes and options', () => {
  assert.throws(
    () => addTagsToNotes(sampleNotes, ['n-alpha001'], 'ops', { now: 'today' as unknown as Date }),
    expectValidation(/batch timestamp must be a valid Date/),
  );
  assert.throws(
    () => addTagsToNotes(sampleNotes, ['n-alpha001'], 'ops', { now: new Date('invalid') }),
    expectValidation(/batch timestamp must be a valid Date/),
  );
  assert.throws(
    () => addTagsToNotes(sampleNotes, ['n-alpha001'], 'ops', { now: NOW, mode: 'ignore' as unknown as 'strict' }),
    expectValidation(/batch mode must be one of: strict, best-effort/),
  );
  assert.throws(
    () => addTagsToNotes(sampleNotes, ['n-alpha001'], 'ops', {
      now: NOW,
      limits: { ...DEFAULT_NOTE_LIMITS, maxTags: 500 },
    }),
    expectValidation(/maxTags must be between 0 and 100/),
  );
  assert.throws(
    () => addTagsToNotes(sampleNotes, ['n-alpha001'], 'ops', { now: NOW, extra: 1 } as unknown as object),
    expectValidation(/batch tag options has unknown key\(s\): extra/),
  );
  assert.throws(
    () => addTagsToNotes(sampleNotes, ['n-alpha001'], 'ops', null as unknown as object),
    expectValidation(/batch tag options must be an object/),
  );
  assert.throws(
    () => addTagsToNotes(sampleNotes, 'n-alpha001' as unknown as readonly string[], 'ops', { now: NOW }),
    expectValidation(/batch targets must be an array of strings/),
  );
  assert.throws(
    () => addTagsToNotes(sampleNotes, ['n-alpha001'], 'bad tag', { now: NOW }),
    expectValidation(/tag must not contain whitespace/),
  );
});
