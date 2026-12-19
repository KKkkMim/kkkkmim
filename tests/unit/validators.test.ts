import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DANGEROUS_KEYS,
  findUnknownKeys,
  hasDefinedKey,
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
  rejectUnknownKeys,
} from '../../src/core/validators.ts';
import { ValidationError } from '../../src/core/errors.ts';
import { assertCodedError, expectValidation } from '../helpers/index.ts';

test('requireObject accepts plain objects and rejects non-objects', () => {
  const value = { a: 1 };
  assert.equal(requireObject(value, 'config'), value);
  for (const bad of [null, undefined, [], 'text', 42, true]) {
    assert.throws(
      () => requireObject(bad, 'config'),
      expectValidation(/^config must be an object$/),
    );
  }
  const error = assertCodedError(() => requireObject([], 'config'), 'VALIDATION_ERROR');
  assert.deepEqual(error.details, { label: 'config', received: 'array' });
});

test('requirePresent rejects null and undefined only', () => {
  assert.equal(requirePresent(0, 'count'), 0);
  assert.equal(requirePresent('', 'title'), '');
  assert.equal(requirePresent(false, 'flag'), false);
  for (const bad of [null, undefined]) {
    const error = assertCodedError(
      () => requirePresent(bad, 'title'),
      'VALIDATION_ERROR',
      /^title is required$/,
    );
    assert.equal(error.details.label, 'title');
  }
});

test('string helpers enforce trimming, presence and bounds', () => {
  assert.equal(requireBoundedString('  hello  ', 'name'), 'hello');
  assert.equal(requireBoundedString('  raw  ', 'name', { trim: false }), '  raw  ');
  assert.equal(requireNonEmptyString('value', 'name'), 'value');
  assert.equal(requireText('', 'body'), '');
  assert.equal(requireText('  spaced  ', 'body', { trim: false }), '  spaced  ');
  assert.equal(requireText('abc', 'body', { max: 3 }), 'abc');

  assert.throws(() => requireNonEmptyString('   ', 'name'), expectValidation(/must not be empty/));
  assert.throws(
    () => requireNonEmptyString('ab', 'name', { min: 3 }),
    expectValidation(/must be at least 3 characters long/),
  );
  assert.throws(
    () => requireBoundedString('abcd', 'name', { max: 3 }),
    expectValidation(/must be at most 3 characters long/),
  );
  assert.throws(() => requireBoundedString(123, 'name'), expectValidation(/must be a string/));
});

test('requireBoundedString rejects malformed rule bounds loudly', () => {
  assert.throws(
    () => requireBoundedString('x', 'name', { min: -1 }),
    expectValidation(/invalid minimum length for name/),
  );
  assert.throws(
    () => requireBoundedString('x', 'name', { min: 1.5 }),
    expectValidation(/invalid minimum length for name/),
  );
  assert.throws(
    () => requireBoundedString('x', 'name', { min: 5, max: 2 }),
    expectValidation(/invalid maximum length for name/),
  );
  assert.throws(
    () => requireBoundedString('x', 'name', { max: 2.5 }),
    expectValidation(/invalid maximum length for name/),
  );
});

test('requireChoice accepts only listed literal values', () => {
  assert.equal(requireChoice('any', 'tag mode', ['any', 'all']), 'any');
  assert.throws(
    () => requireChoice('some', 'tag mode', ['any', 'all']),
    expectValidation(/tag mode must be one of: any, all/),
  );
  assert.throws(() => requireChoice(1, 'tag mode', ['any', 'all']), expectValidation(/must be a string/));
  const error = assertCodedError(
    () => requireChoice('some', 'tag mode', ['any', 'all']),
    'VALIDATION_ERROR',
  );
  assert.deepEqual(error.details.allowed, ['any', 'all']);
  assert.equal(error.details.received, 'some');
});

test('requireIntegerInRange validates bounds and integer values', () => {
  assert.equal(requireIntegerInRange(5, 'count', { min: 1, max: 10 }), 5);
  assert.equal(requireIntegerInRange(1, 'count', { min: 1, max: 1 }), 1);
  assert.throws(() => requireIntegerInRange(1.5, 'count'), expectValidation(/must be an integer/));
  assert.throws(() => requireIntegerInRange('5', 'count'), expectValidation(/must be an integer/));
  assert.throws(
    () => requireIntegerInRange(Number.MAX_SAFE_INTEGER + 1, 'count'),
    expectValidation(/must be a safe integer/),
  );
  assert.throws(
    () => requireIntegerInRange(0, 'count', { min: 1, max: 10 }),
    expectValidation(/must be between 1 and 10/),
  );
  assert.throws(
    () => requireIntegerInRange(11, 'count', { min: 1, max: 10 }),
    expectValidation(/must be between 1 and 10/),
  );
  assert.throws(
    () => requireIntegerInRange(5, 'count', { min: 5, max: 2 }),
    expectValidation(/invalid integer bounds for count/),
  );
  assert.throws(
    () => requireIntegerInRange(5, 'count', { min: 1.5, max: 10 }),
    expectValidation(/invalid integer bounds for count/),
  );
});

test('requireLimit resolves defaults and enforces [1, max]', () => {
  assert.equal(requireLimit(undefined, 'limit', { defaultValue: 20, max: 200 }), 20);
  assert.equal(requireLimit(1, 'limit', { defaultValue: 20, max: 200 }), 1);
  assert.equal(requireLimit(200, 'limit', { defaultValue: 20, max: 200 }), 200);
  assert.throws(
    () => requireLimit(0, 'limit', { defaultValue: 20, max: 200 }),
    expectValidation(/limit must be between 1 and 200/),
  );
  assert.throws(
    () => requireLimit(201, 'limit', { defaultValue: 20, max: 200 }),
    expectValidation(/limit must be between 1 and 200/),
  );
  assert.throws(
    () => requireLimit(null, 'limit', { defaultValue: 20, max: 200 }),
    expectValidation(/limit must be an integer/),
  );
  assert.throws(
    () => requireLimit(2.5, 'limit', { defaultValue: 20, max: 200 }),
    expectValidation(/limit must be an integer/),
  );
});

test('requireFunction accepts callables and rejects other values', () => {
  const fn = () => 1;
  assert.equal(requireFunction(fn, 'clock'), fn);
  assert.throws(() => requireFunction('nope', 'clock'), expectValidation(/^clock must be a function$/));
  assert.throws(() => requireFunction(null, 'clock'), expectValidation(/^clock must be a function$/));
});

test('requireArray enforces item-count bounds and rejects non-arrays', () => {
  const list = [1, 2, 3];
  assert.equal(requireArray(list, 'items'), list);
  assert.equal(requireArray([], 'items', { minLength: 0 }).length, 0);
  assert.throws(() => requireArray('nope', 'items'), expectValidation(/items must be an array/));
  assert.throws(
    () => requireArray([1], 'items', { minLength: 2 }),
    expectValidation(/items must contain at least 2 item\(s\)/),
  );
  assert.throws(
    () => requireArray([1, 2, 3], 'items', { maxLength: 2 }),
    expectValidation(/items must contain at most 2 item\(s\)/),
  );
  assert.throws(
    () => requireArray([], 'items', { minLength: -1 }),
    expectValidation(/invalid minimum length for items/),
  );
  assert.throws(
    () => requireArray([], 'items', { minLength: 3, maxLength: 2 }),
    expectValidation(/invalid maximum length for items/),
  );
});

test('requireIdentifier trims and validates ids', () => {
  assert.equal(requireIdentifier('  n-abc123  ', 'note id'), 'n-abc123');
  assert.equal(requireIdentifier('n_1-2', 'note id'), 'n_1-2');
  assert.throws(
    () => requireIdentifier('a', 'note id'),
    expectValidation(/note id must be at least 2 characters long/),
  );
  assert.equal(requireIdentifier('  ab  ', 'note id'), 'ab');
  assert.throws(
    () => requireIdentifier('-bad', 'note id'),
    expectValidation(/note id may only contain letters, digits, "_" and "-"/),
  );
  assert.throws(
    () => requireIdentifier('n-1', 'note id', { min: 4 }),
    expectValidation(/note id must be at least 4 characters long/),
  );
  assert.throws(
    () => requireIdentifier('x'.repeat(65), 'note id'),
    expectValidation(/note id must be at most 64 characters long/),
  );
  assert.throws(() => requireIdentifier(42, 'note id'), expectValidation(/note id must be a string/));
});

test('requirePrefix accepts letters and digits within the length limit', () => {
  assert.equal(requirePrefix('n'), 'n');
  assert.equal(requirePrefix(''), '');
  assert.equal(requirePrefix('abc123'), 'abc123');
  assert.throws(
    () => requirePrefix('', 'id prefix', { allowEmpty: false }),
    expectValidation(/id prefix must not be empty/),
  );
  assert.throws(
    () => requirePrefix('bad-prefix', 'id prefix'),
    expectValidation(/id prefix may only contain letters and digits/),
  );
  assert.throws(
    () => requirePrefix('abcdef', 'id prefix', { maxLength: 3 }),
    expectValidation(/id prefix must be at most 3 characters long/),
  );
  assert.throws(
    () => requirePrefix('a'.repeat(13), 'id prefix'),
    expectValidation(/id prefix must be at most 12 characters long/),
  );
  assert.throws(() => requirePrefix(7, 'id prefix'), expectValidation(/id prefix must be a string/));
});

test('findUnknownKeys and rejectUnknownKeys detect extra and dangerous keys', () => {
  assert.deepEqual(findUnknownKeys({ a: 1, b: 2 }, ['a', 'b']), []);
  assert.deepEqual(findUnknownKeys({ a: 1, b: 2, c: 3 }, ['a']), ['b', 'c']);
  assert.deepEqual(findUnknownKeys({}, ['a']), []);

  const polluted = JSON.parse('{"safe":1,"__proto__":{"x":1},"constructor":2}') as Record<
    string,
    unknown
  >;
  const unknown = findUnknownKeys(polluted, ['safe']);
  assert.ok(unknown.includes('__proto__'));
  assert.ok(unknown.includes('constructor'));

  assert.doesNotThrow(() => rejectUnknownKeys({ a: 1 }, ['a'], 'config'));
  const error = assertCodedError(
    () => rejectUnknownKeys({ a: 1, extra: true }, ['a'], 'config'),
    'VALIDATION_ERROR',
    /^config has unknown key\(s\): extra$/,
  );
  assert.deepEqual(error.details, { label: 'config', unknown: ['extra'] });
  assert.deepEqual(DANGEROUS_KEYS, ['__proto__', 'constructor', 'prototype']);
  assert.ok(Object.isFrozen(DANGEROUS_KEYS));
});

test('hasDefinedKey only reports own properties with defined values', () => {
  assert.equal(hasDefinedKey({ a: 1 }, 'a'), true);
  assert.equal(hasDefinedKey({ a: undefined }, 'a'), false);
  assert.equal(hasDefinedKey({}, 'a'), false);
  assert.equal(hasDefinedKey({}, 'toString'), false);
});
