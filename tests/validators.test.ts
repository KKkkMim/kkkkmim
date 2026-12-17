import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ValidationError } from '../src/core/errors.ts';
import {
  DANGEROUS_KEYS,
  findUnknownKeys,
  hasDefinedKey,
  rejectUnknownKeys,
  requireArray,
  requireBoundedString,
  requireChoice,
  requireFunction,
  requireIdentifier,
  requireIntegerInRange,
  requireLimit,
  requireNonEmptyString,
  requireObject,
  requirePrefix,
  requirePresent,
  requireText,
} from '../src/core/validators.ts';
import { requireInteger, requireStringArray } from '../src/utils/validate.ts';

const isValidationError = (error: unknown): boolean => error instanceof ValidationError;

test('requireObject wraps assertPlainObject with a labelled message', () => {
  assert.deepEqual(requireObject({ a: 1 }, 'payload'), { a: 1 });
  assert.throws(() => requireObject(null, 'payload'), /payload must be an object/);
  assert.throws(() => requireObject([], 'payload'), /payload must be an object/);
  assert.throws(
    () => requireObject('x', 'payload'),
    (error: unknown) => isValidationError(error) && error.details.received === 'string',
  );
});

test('requirePresent rejects null and undefined while allowing falsy values', () => {
  assert.equal(requirePresent('value', 'title'), 'value');
  assert.equal(requirePresent(0, 'count'), 0);
  assert.equal(requirePresent(false, 'flag'), false);
  assert.equal(requirePresent('', 'body'), '');

  assert.throws(
    () => requirePresent(undefined, 'store'),
    (error: unknown) => isValidationError(error) && /store is required/.test(error.message),
  );
  assert.throws(
    () => requirePresent(null, 'config'),
    (error: unknown) =>
      isValidationError(error) && /config is required/.test(error.message) && error.details.received === 'null',
  );
});

test('requireNonEmptyString and requireText enforce empty and length boundaries', () => {
  assert.equal(requireNonEmptyString('  hello  ', 'title'), 'hello');
  assert.equal(requireText('', 'body'), '');
  assert.equal(requireText('  keep  ', 'body', { trim: false }), '  keep  ');
  assert.throws(() => requireNonEmptyString('   ', 'title'), /title must not be empty/);
  assert.throws(() => requireNonEmptyString('abc', 'title', { min: 4 }), /at least 4 characters/);
  assert.throws(() => requireNonEmptyString('abcdef', 'title', { max: 3 }), /at most 3 characters/);
  assert.throws(() => requireText(null, 'body'), /body must be a string/);
});

test('requireBoundedString rejects invalid rule configuration instead of accepting everything', () => {
  assert.equal(requireBoundedString('abcd', 'name', { min: 2, max: 4 }), 'abcd');
  assert.throws(
    () => requireBoundedString('abc', 'name', { min: 5, max: 2 }),
    (error: unknown) => isValidationError(error) && /invalid maximum length/.test(error.message),
  );
  assert.throws(
    () => requireBoundedString('abc', 'name', { min: -1 }),
    (error: unknown) => isValidationError(error) && /invalid minimum length/.test(error.message),
  );
});

test('requireChoice accepts only supported literal values', () => {
  assert.equal(requireChoice('iso', 'dateFormat', ['iso', 'date'] as const), 'iso');
  assert.throws(
    () => requireChoice('relative', 'dateFormat', ['iso', 'date'] as const),
    (error: unknown) =>
      isValidationError(error) &&
      /dateFormat must be one of: iso, date/.test(error.message) &&
      Array.isArray(error.details.allowed),
  );
  assert.throws(() => requireChoice(1, 'dateFormat', ['iso']), /dateFormat must be a string/);
});

test('requireIntegerInRange and requireInteger reject unsafe or out-of-range numbers', () => {
  assert.equal(requireIntegerInRange(5, 'limit', { min: 1, max: 10 }), 5);
  assert.throws(() => requireIntegerInRange(0, 'limit', { min: 1, max: 10 }), /between 1 and 10/);
  assert.throws(
    () => requireIntegerInRange(5, 'limit', { min: 10, max: 1 }),
    (error: unknown) => isValidationError(error) && /invalid integer bounds/.test(error.message),
  );
  assert.throws(() => requireInteger(Number.MAX_SAFE_INTEGER + 1, 'limit'), /safe integer/);
  assert.throws(() => requireInteger(Number.POSITIVE_INFINITY, 'limit'), /must be an integer/);
});

test('requireLimit applies defaults and validates supplied values', () => {
  assert.equal(requireLimit(undefined, 'limit', { defaultValue: 20, max: 200 }), 20);
  assert.equal(requireLimit(5, 'limit', { defaultValue: 20, max: 200 }), 5);
  assert.throws(() => requireLimit(0, 'limit', { defaultValue: 20, max: 200 }), /between 1 and 200/);
  assert.throws(() => requireLimit(1.5, 'limit', { defaultValue: 20, max: 200 }), /must be an integer/);
  assert.throws(() => requireLimit(null, 'limit', { defaultValue: 20, max: 200 }), /must be an integer/);
});

test('requireFunction rejects non-callable values', () => {
  const fn = (): number => 1;
  assert.equal(requireFunction(fn, 'now'), fn);
  assert.throws(() => requireFunction('now', 'now'), /now must be a function/);
  assert.throws(() => requireFunction(null, 'generateId'), /generateId must be a function/);
});

test('requireArray enforces container type and item-count bounds', () => {
  assert.deepEqual([...requireArray([1, 2], 'items')], [1, 2]);
  assert.deepEqual([...requireArray([], 'items', { minLength: 0 })], []);
  assert.throws(() => requireArray('nope', 'items'), /items must be an array/);
  assert.throws(() => requireArray([1], 'items', { minLength: 2 }), /at least 2 item\(s\)/);
  assert.throws(() => requireArray([1, 2, 3], 'items', { maxLength: 2 }), /at most 2 item\(s\)/);
  assert.throws(() => requireArray([1], 'items', { minLength: 3, maxLength: 1 }), /invalid maximum length/);
});

test('requireIdentifier and requirePrefix validate ids and prefixes', () => {
  assert.equal(requireIdentifier('  n-abc12345  ', 'note.id'), 'n-abc12345');
  assert.equal(requireIdentifier('abcd', 'note id', { min: 4 }), 'abcd');
  assert.throws(() => requireIdentifier('bad id', 'note id'), /note id may only contain/);
  assert.throws(() => requireIdentifier('', 'note id'), /note id must be at least 2 characters/);
  assert.throws(() => requireIdentifier(42, 'note id'), /note id must be a string/);

  assert.equal(requirePrefix('', 'config.notes.idPrefix'), '');
  assert.equal(requirePrefix('note2026', 'config.notes.idPrefix'), 'note2026');
  assert.throws(() => requirePrefix('', 'idPrefix', { allowEmpty: false }), /idPrefix must not be empty/);
  assert.throws(() => requirePrefix('bad-prefix', 'idPrefix'), /idPrefix may only contain letters and digits/);
  assert.throws(() => requirePrefix('a'.repeat(13), 'idPrefix'), /at most 12 characters/);
  assert.throws(() => requirePrefix(7, 'idPrefix'), /idPrefix must be a string/);
});

test('findUnknownKeys detects typos and prototype-polluting keys', () => {
  assert.deepEqual(findUnknownKeys({ a: 1, b: 2 }, ['a']), ['b']);
  assert.deepEqual(findUnknownKeys({ a: 1 }, ['a']), []);

  const polluted = JSON.parse('{"title":"ok","__proto__":{"admin":true}}') as Record<string, unknown>;
  assert.deepEqual(findUnknownKeys(polluted, ['title']), ['__proto__']);
  for (const key of DANGEROUS_KEYS) {
    assert.equal(DANGEROUS_KEYS.includes(key), true);
  }

  assert.throws(
    () => rejectUnknownKeys({ a: 1, typo: 2 }, ['a'], 'payload'),
    (error: unknown) =>
      isValidationError(error) &&
      /payload has unknown key\(s\): typo/.test(error.message) &&
      Array.isArray(error.details.unknown),
  );
  assert.doesNotThrow(() => rejectUnknownKeys({ a: 1 }, ['a'], 'payload'));
});

test('hasDefinedKey distinguishes own defined keys from missing or inherited ones', () => {
  const source: Record<string, unknown> = { present: 1, blank: undefined };
  assert.equal(hasDefinedKey(source, 'present'), true);
  assert.equal(hasDefinedKey(source, 'blank'), false);
  assert.equal(hasDefinedKey(source, 'toString'), false);
  assert.equal(hasDefinedKey(source, 'missing'), false);
});

test('requireStringArray enforces item-count bounds', () => {
  assert.deepEqual(requireStringArray(['a', 'b'], 'tags', { minItems: 1, maxItems: 3 }), ['a', 'b']);
  assert.throws(() => requireStringArray([], 'tags', { minItems: 1 }), /at least 1 item\(s\)/);
  assert.throws(() => requireStringArray(['a', 'b'], 'tags', { maxItems: 1 }), /at most 1 item\(s\)/);
});
