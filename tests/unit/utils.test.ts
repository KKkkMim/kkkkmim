import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPlainObject,
  describeType,
  isPlainObject,
  requireBoolean,
  requireInteger,
  requireString,
  requireStringArray,
  toInteger,
} from '../../src/utils/validate.ts';
import {
  DATE_DISPLAY_FORMATS,
  formatDate,
  isDateDisplayFormat,
  isValidIsoTimestamp,
  requireIsoTimestamp,
  toIsoTimestamp,
} from '../../src/utils/dates.ts';
import {
  createId,
  isValidId,
  isValidIdPrefix,
  requireId,
} from '../../src/utils/ids.ts';
import {
  canonicalText,
  compareStrings,
  normalizeForSearch,
  normalizeTagText,
} from '../../src/utils/text.ts';
import { expectValidation } from '../helpers/index.ts';

test('validate helpers classify values and plain objects', () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject('x'), false);

  assert.equal(describeType(null), 'null');
  assert.equal(describeType([]), 'array');
  assert.equal(describeType(new Date()), 'date');
  assert.equal(describeType(undefined), 'undefined');
  assert.equal(describeType(1), 'number');

  assert.deepEqual(assertPlainObject({ a: 1 }, 'x'), { a: 1 });
  assert.throws(() => assertPlainObject([], 'x'), expectValidation(/x must be an object/));
});

test('requireString trims by default and enforces length bounds', () => {
  assert.equal(requireString('  hi  ', 'name'), 'hi');
  assert.equal(requireString('  hi  ', 'name', { trim: false }), '  hi  ');
  assert.equal(requireString('', 'body', { min: 0 }), '');
  assert.throws(() => requireString(undefined, 'name'), expectValidation(/name must be a string/));
  assert.throws(() => requireString('   ', 'name'), expectValidation(/name must not be empty/));
  assert.throws(
    () => requireString('ab', 'name', { min: 3 }),
    expectValidation(/name must be at least 3 characters long/),
  );
  assert.throws(
    () => requireString('abcd', 'name', { max: 3 }),
    expectValidation(/name must be at most 3 characters long/),
  );
  assert.throws(
    () => requireString('x', 'name', { min: -1 }),
    expectValidation(/invalid bounds for name/),
  );
  assert.throws(
    () => requireString('x', 'name', { min: 5, max: 2 }),
    expectValidation(/invalid bounds for name/),
  );
});

test('requireInteger and toInteger normalize and bound integers', () => {
  assert.equal(requireInteger(4, 'count'), 4);
  assert.equal(requireInteger(-4, 'count', { min: -10, max: 10 }), -4);
  assert.throws(() => requireInteger(4.2, 'count'), expectValidation(/count must be an integer/));
  assert.throws(() => requireInteger('4', 'count'), expectValidation(/count must be an integer/));
  assert.throws(
    () => requireInteger(Number.MAX_SAFE_INTEGER + 1, 'count'),
    expectValidation(/count must be a safe integer/),
  );
  assert.throws(
    () => requireInteger(11, 'count', { min: 1, max: 10 }),
    expectValidation(/count must be between 1 and 10/),
  );

  assert.equal(toInteger(' 42 ', 'count'), 42);
  assert.equal(toInteger('+7', 'count'), 7);
  assert.equal(toInteger('-3', 'count', { min: -5, max: 0 }), -3);
  assert.equal(toInteger(9, 'count'), 9);
  assert.throws(() => toInteger('4.2', 'count'), expectValidation(/count must be an integer/));
  assert.throws(() => toInteger('abc', 'count'), expectValidation(/count must be an integer/));
  assert.throws(() => toInteger(true as unknown as string, 'count'), expectValidation(/must be an integer/));
  assert.throws(() => toInteger('12', 'count', { max: 10 }), expectValidation(/between/));
});

test('requireBoolean and requireStringArray validate collections', () => {
  assert.equal(requireBoolean(true, 'flag'), true);
  assert.equal(requireBoolean(false, 'flag'), false);
  assert.throws(() => requireBoolean('true', 'flag'), expectValidation(/flag must be a boolean/));

  assert.deepEqual(requireStringArray([' a ', 'b'], 'tags'), ['a', 'b']);
  assert.deepEqual(requireStringArray([], 'tags'), []);
  assert.throws(() => requireStringArray('tags', 'tags'), expectValidation(/tags must be an array/));
  assert.throws(
    () => requireStringArray([], 'tags', { minItems: 1 }),
    expectValidation(/must contain at least 1 item/),
  );
  assert.throws(
    () => requireStringArray(['a', 'b'], 'tags', { maxItems: 1 }),
    expectValidation(/must contain at most 1 item/),
  );
  assert.throws(
    () => requireStringArray(['ok', '   '], 'tags'),
    expectValidation(/tags\[1\] must not be empty/),
  );
  assert.throws(
    () => requireStringArray(['toolong'], 'tags', { max: 3 }),
    expectValidation(/tags\[0\] must be at most 3 characters long/),
  );
  assert.throws(
    () => requireStringArray([], 'tags', { minItems: 2, maxItems: 1 }),
    expectValidation(/invalid bounds for tags items/),
  );
});

test('date helpers validate ISO timestamps and format displays', () => {
  const iso = '2026-12-19T12:00:00.000Z';
  assert.equal(isValidIsoTimestamp(iso), true);
  assert.equal(isValidIsoTimestamp('2026-12-19T12:00:00Z'), true);
  assert.equal(isValidIsoTimestamp('2026-12-19'), false);
  assert.equal(isValidIsoTimestamp('2026-13-40T99:00:00.000Z'), false);
  assert.equal(isValidIsoTimestamp(123), false);

  assert.equal(requireIsoTimestamp(iso, 'createdAt'), iso);
  assert.throws(
    () => requireIsoTimestamp('not-a-date', 'createdAt'),
    expectValidation(/createdAt must be an ISO-8601 UTC timestamp/),
  );

  assert.equal(toIsoTimestamp(new Date(iso)), iso);
  assert.throws(() => toIsoTimestamp(new Date('invalid')), expectValidation(/invalid date/i));
  assert.throws(
    () => toIsoTimestamp(null as unknown as Date),
    expectValidation(/invalid date/i),
  );

  assert.deepEqual(DATE_DISPLAY_FORMATS, ['iso', 'date', 'datetime']);
  assert.equal(isDateDisplayFormat('iso'), true);
  assert.equal(isDateDisplayFormat('datetime'), true);
  assert.equal(isDateDisplayFormat('relative'), false);
  assert.equal(isDateDisplayFormat(null), false);

  assert.equal(formatDate(iso, 'iso'), iso);
  assert.equal(formatDate(iso, 'date'), '2026-12-19');
  assert.equal(formatDate(iso, 'datetime'), '2026-12-19 12:00:00 UTC');
  assert.equal(formatDate(iso), iso);
  assert.throws(
    () => formatDate('bad', 'date'),
    expectValidation(/timestamp must be an ISO-8601 UTC string/),
  );
});

test('id helpers validate identifiers and generate deterministic ids', () => {
  assert.equal(isValidId('n-abc123'), true);
  assert.equal(isValidId('a'), false);
  assert.equal(isValidId('-abc'), false);
  assert.equal(isValidId('n abc'), false);
  assert.equal(isValidId(123), false);

  assert.equal(isValidIdPrefix('n'), true);
  assert.equal(isValidIdPrefix(''), true);
  assert.equal(isValidIdPrefix('bad-prefix'), false);
  assert.equal(isValidIdPrefix('a'.repeat(13)), false);

  assert.equal(requireId('  n-abc123  '), 'n-abc123');
  assert.throws(() => requireId('a'), expectValidation(/at least 2 characters long/));
  assert.throws(() => requireId('n bad'), expectValidation(/may only contain letters, digits/));

  const bytes = (): Uint8Array => new Uint8Array([0, 1, 2, 3]);
  assert.equal(createId({ prefix: 'n', length: 4, random: bytes }), 'n-abcd');
  assert.equal(createId({ prefix: '', length: 4, random: bytes }), 'abcd');
  assert.match(createId({ prefix: 'n', length: 8 }), /^n-[a-z0-9]{8}$/);

  assert.throws(
    () => createId({ prefix: 'bad-prefix' }),
    expectValidation(/id prefix must contain only letters and digits/),
  );
  assert.throws(() => createId({ length: 3 }), expectValidation(/id length must be between 4 and 64/));
  assert.throws(() => createId({ length: 65 }), expectValidation(/id length must be between 4 and 64/));
  assert.throws(
    () => createId({ random: 'nope' as unknown as (size: number) => Uint8Array }),
    expectValidation(/id random source must be a function/),
  );
  assert.throws(
    () => createId({ length: 4, random: () => new Uint8Array(2) }),
    expectValidation(/must return the requested number of bytes/),
  );
});

test('text helpers normalize Unicode and sort by code unit', () => {
  const composed = 'caf\u00e9';
  const decomposed = 'cafe\u0301';
  assert.equal(canonicalText(decomposed), composed);
  assert.equal(normalizeForSearch('CAF\u00c9'), composed);
  assert.equal(normalizeForSearch(decomposed).toUpperCase(), normalizeForSearch('CAF\u00c9').toUpperCase());
  assert.equal(normalizeForSearch(decomposed), composed);
  assert.equal(normalizeTagText('  Dev  '), 'dev');
  assert.equal(normalizeTagText('e\u0301'), '\u00e9');

  assert.equal(compareStrings('a', 'a'), 0);
  assert.equal(compareStrings('a', 'b'), -1);
  assert.equal(compareStrings('b', 'a'), 1);
  assert.equal(compareStrings('Z', 'a'), -1);
  assert.deepEqual(['beta', 'Alpha', 'alpha'].sort(compareStrings), ['Alpha', 'alpha', 'beta']);
});
