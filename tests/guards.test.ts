import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ValidationError } from '../src/core/errors.ts';
import { isValidIdPrefix, requireId } from '../src/utils/ids.ts';
import { requireIsoTimestamp } from '../src/utils/dates.ts';
import { isPlainFileName, isSafeRelativePath } from '../src/utils/paths.ts';

test('requireId trims valid ids and rejects malformed or out-of-range values', () => {
  assert.equal(requireId('  n-abc12345  '), 'n-abc12345');
  assert.equal(requireId('n-abc12345', 'note.id'), 'n-abc12345');
  assert.equal(requireId('abcd', 'note id', { min: 4, max: 8 }), 'abcd');

  assert.throws(
    () => requireId('bad id', 'note id'),
    (error: unknown) =>
      error instanceof ValidationError && /note id may only contain letters, digits/.test(error.message),
  );
  assert.throws(() => requireId('a', 'note id'), /note id must be at least 2 characters long/);
  assert.throws(() => requireId('abc', 'note id', { min: 4 }), /at least 4 characters long/);
  assert.throws(() => requireId('x'.repeat(65), 'note id'), /at most 64 characters long/);
  assert.throws(() => requireId(42, 'note id'), /note id must be a string/);
  assert.throws(() => requireId(null, 'note id'), /note id must be a string/);
  assert.throws(() => requireId('   ', 'note id'), /note id must be at least 2 characters long/);
});

test('isValidIdPrefix accepts letters, digits and the empty prefix within the length limit', () => {
  assert.equal(isValidIdPrefix(''), true);
  assert.equal(isValidIdPrefix('n'), true);
  assert.equal(isValidIdPrefix('note2026'), true);
  assert.equal(isValidIdPrefix('a'.repeat(12)), true);
  assert.equal(isValidIdPrefix('a'.repeat(13)), false);
  assert.equal(isValidIdPrefix('bad-prefix'), false);
  assert.equal(isValidIdPrefix('has space'), false);
  assert.equal(isValidIdPrefix(42), false);
  assert.equal(isValidIdPrefix(null), false);
});

test('requireIsoTimestamp accepts UTC timestamps and reports invalid input', () => {
  assert.equal(requireIsoTimestamp('2026-12-16T14:06:01.000Z', 'note.createdAt'), '2026-12-16T14:06:01.000Z');
  assert.equal(requireIsoTimestamp('2026-12-16T14:06:01Z'), '2026-12-16T14:06:01Z');

  assert.throws(
    () => requireIsoTimestamp('yesterday', 'note.createdAt'),
    (error: unknown) =>
      error instanceof ValidationError &&
      /note\.createdAt must be an ISO-8601 UTC timestamp/.test(error.message) &&
      error.details.received === 'string',
  );
  assert.throws(
    () => requireIsoTimestamp(123, 'note.updatedAt'),
    (error: unknown) =>
      error instanceof ValidationError &&
      /note\.updatedAt must be an ISO-8601 UTC timestamp/.test(error.message) &&
      error.details.received === 'number',
  );
  assert.throws(() => requireIsoTimestamp(null), /timestamp must be an ISO-8601 UTC timestamp/);
});

test('isPlainFileName accepts plain names and rejects path-like values', () => {
  assert.equal(isPlainFileName('notes.json'), true);
  assert.equal(isPlainFileName('notes'), true);
  assert.equal(isPlainFileName(''), false);
  assert.equal(isPlainFileName('.'), false);
  assert.equal(isPlainFileName('..'), false);
  assert.equal(isPlainFileName('sub/notes.json'), false);
  assert.equal(isPlainFileName('sub\\notes.json'), false);
  assert.equal(isPlainFileName('notes\0.json'), false);
  assert.equal(isPlainFileName(null), false);
  assert.equal(isPlainFileName(42), false);
});

test('isSafeRelativePath accepts nested relative paths and rejects escapes', () => {
  assert.equal(isSafeRelativePath('.kkkkmim'), true);
  assert.equal(isSafeRelativePath('notes/data'), true);
  assert.equal(isSafeRelativePath('notes\\data'), true);

  assert.equal(isSafeRelativePath(''), false);
  assert.equal(isSafeRelativePath('   '), false);
  assert.equal(isSafeRelativePath('/etc/kkkkmim'), false);
  assert.equal(isSafeRelativePath('C:\\notes'), false);
  assert.equal(isSafeRelativePath('../outside'), false);
  assert.equal(isSafeRelativePath('notes/../outside'), false);
  assert.equal(isSafeRelativePath('notes/./data'), false);
  assert.equal(isSafeRelativePath('notes\0data'), false);
  assert.equal(isSafeRelativePath(undefined), false);
});
