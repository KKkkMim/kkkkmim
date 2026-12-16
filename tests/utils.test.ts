import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ValidationError } from '../src/core/errors.ts';
import {
  assertPlainObject,
  describeType,
  isPlainObject,
  requireBoolean,
  requireInteger,
  requireString,
  requireStringArray,
  toInteger,
} from '../src/utils/validate.ts';
import { createId, isValidId } from '../src/utils/ids.ts';
import {
  formatDate,
  isDateDisplayFormat,
  isValidIsoTimestamp,
  toIsoTimestamp,
} from '../src/utils/dates.ts';

test('isPlainObject distinguishes objects from arrays and null', () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject(Object.create(null)), true);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject('x'), false);
  assert.equal(isPlainObject(42), false);
});

test('describeType reports readable type names', () => {
  assert.equal(describeType(null), 'null');
  assert.equal(describeType([]), 'array');
  assert.equal(describeType(new Date()), 'date');
  assert.equal(describeType(1), 'number');
  assert.equal(describeType('a'), 'string');
  assert.equal(describeType(undefined), 'undefined');
});

test('assertPlainObject throws ValidationError for non-objects', () => {
  assert.deepEqual(assertPlainObject({ a: 1 }, 'input'), { a: 1 });
  assert.throws(
    () => assertPlainObject('nope', 'payload'),
    (error: unknown) =>
      error instanceof ValidationError && error.message === 'payload must be an object',
  );
});

test('requireString trims and enforces length bounds', () => {
  assert.equal(requireString('  hello  ', 'name'), 'hello');
  assert.equal(requireString('  keep  ', 'name', { trim: false }), '  keep  ');
  assert.equal(requireString('', 'name', { min: 0 }), '');
  assert.throws(() => requireString('   ', 'name'), /name must not be empty/);
  assert.throws(() => requireString('ab', 'name', { min: 3 }), /at least 3 characters/);
  assert.throws(() => requireString('abcdef', 'name', { max: 3 }), /at most 3 characters/);
  assert.throws(() => requireString(123, 'name'), /name must be a string/);
});

test('requireInteger and toInteger enforce integer bounds', () => {
  assert.equal(requireInteger(3, 'count', { min: 1, max: 5 }), 3);
  assert.throws(() => requireInteger(1.5, 'count'), /must be an integer/);
  assert.throws(() => requireInteger('3', 'count'), /must be an integer/);
  assert.throws(() => requireInteger(9, 'count', { min: 1, max: 5 }), /between 1 and 5/);

  assert.equal(toInteger(' 42 ', 'limit'), 42);
  assert.equal(toInteger('-7', 'limit', { min: -10 }), -7);
  assert.equal(toInteger(5, 'limit', { min: 1, max: 10 }), 5);
  assert.throws(() => toInteger('4.2', 'limit'), /must be an integer/);
  assert.throws(() => toInteger('abc', 'limit'), /must be an integer/);
  assert.throws(() => toInteger('', 'limit'), /must be an integer/);
  assert.throws(() => toInteger('0', 'limit', { min: 1 }), /between 1 and/);
  assert.throws(() => toInteger(true as unknown as number, 'limit'), /must be an integer/);
});

test('requireBoolean and requireStringArray validate container types', () => {
  assert.equal(requireBoolean(true, 'flag'), true);
  assert.throws(() => requireBoolean('yes', 'flag'), /must be a boolean/);
  assert.deepEqual(requireStringArray([' a ', 'b'], 'tags'), ['a', 'b']);
  assert.throws(() => requireStringArray('a', 'tags'), /must be an array/);
  assert.throws(() => requireStringArray(['a', 2], 'tags'), /tags\[1\] must be a string/);
});

test('createId builds deterministic prefixed ids from injected randomness', () => {
  const zeros = (size: number): Uint8Array => new Uint8Array(size);
  assert.equal(createId({ prefix: 'n', length: 4, random: zeros }), 'n-aaaa');
  assert.equal(createId({ length: 6, random: zeros }), 'aaaaaa');
  const sequential = (size: number): Uint8Array =>
    Uint8Array.from({ length: size }, (_, index) => index);
  assert.equal(createId({ prefix: 'note', length: 5, random: sequential }), 'note-abcde');
});

test('createId validates prefix, length and random source', () => {
  assert.throws(() => createId({ prefix: 'bad prefix' }), /id prefix must contain only letters and digits/);
  assert.throws(() => createId({ prefix: 'x'.repeat(13) }), /id prefix/);
  assert.throws(() => createId({ length: 3 }), /id length must be between 4 and 64/);
  assert.throws(() => createId({ length: 65 }), /id length must be between 4 and 64/);
  assert.throws(() => createId({ length: 4, random: () => new Uint8Array(2) }), /requested number of bytes/);
  assert.throws(
    () => createId({ random: 'not-a-function' as unknown as (size: number) => Uint8Array }),
    /id random source must be a function/,
  );
});

test('createId output and manual ids pass isValidId', () => {
  const id = createId({ prefix: 'n', length: 8, random: (size) => new Uint8Array(size).fill(7) });
  assert.equal(id, 'n-hhhhhhhh');
  assert.equal(isValidId(id), true);
  assert.equal(isValidId('note_1-ok'), true);
  assert.equal(isValidId('a'), false);
  assert.equal(isValidId('bad id'), false);
  assert.equal(isValidId(''), false);
  assert.equal(isValidId('-leading'), false);
  assert.equal(isValidId(123), false);
  assert.equal(isValidId('x'.repeat(65)), false);
});

test('timestamps are validated, formatted and converted', () => {
  const fixed = new Date('2026-12-16T14:06:01.000Z');
  assert.equal(toIsoTimestamp(fixed), '2026-12-16T14:06:01.000Z');
  assert.throws(() => toIsoTimestamp(new Date('invalid')), /Cannot format an invalid date/);
  assert.throws(() => toIsoTimestamp('2026-12-16' as unknown as Date), /Cannot format an invalid date/);

  assert.equal(isValidIsoTimestamp('2026-12-16T14:06:01Z'), true);
  assert.equal(isValidIsoTimestamp('2026-12-16T14:06:01.123Z'), true);
  assert.equal(isValidIsoTimestamp('2026-12-16'), false);
  assert.equal(isValidIsoTimestamp('2026-12-16 14:06:01Z'), false);
  assert.equal(isValidIsoTimestamp(1700000000000), false);

  const stamp = '2026-12-16T14:06:01.000Z';
  assert.equal(formatDate(stamp), stamp);
  assert.equal(formatDate(stamp, 'iso'), stamp);
  assert.equal(formatDate(stamp, 'date'), '2026-12-16');
  assert.equal(formatDate(stamp, 'datetime'), '2026-12-16 14:06:01 UTC');
  assert.throws(() => formatDate('not-a-date'), /ISO-8601 UTC string/);
});

test('isDateDisplayFormat accepts only supported formats', () => {
  assert.equal(isDateDisplayFormat('iso'), true);
  assert.equal(isDateDisplayFormat('date'), true);
  assert.equal(isDateDisplayFormat('datetime'), true);
  assert.equal(isDateDisplayFormat('relative'), false);
  assert.equal(isDateDisplayFormat(null), false);
});
