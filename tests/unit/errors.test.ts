import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_ERROR_CODES,
  AppError,
  ConfigError,
  ERROR_CODES,
  NotFoundError,
  StorageError,
  UNKNOWN_ERROR_CODE,
  UsageError,
  ValidationError,
  getErrorCode,
  getErrorMessage,
  isAppError,
  isAppErrorCode,
  serializeError,
  toAppError,
} from '../../src/core/errors.ts';

test('ERROR_CODES is frozen and lists every stable code', () => {
  assert.ok(Object.isFrozen(ERROR_CODES));
  assert.ok(Object.isFrozen(ALL_ERROR_CODES));
  assert.deepEqual(ALL_ERROR_CODES, [
    'VALIDATION_ERROR',
    'NOT_FOUND',
    'STORAGE_ERROR',
    'CONFIG_ERROR',
    'USAGE_ERROR',
  ]);
});

test('AppError subclasses expose name, code and formatted toString', () => {
  const cases = [
    [new ValidationError('bad input'), 'ValidationError', ERROR_CODES.VALIDATION_ERROR],
    [new NotFoundError('missing'), 'NotFoundError', ERROR_CODES.NOT_FOUND],
    [new StorageError('disk full'), 'StorageError', ERROR_CODES.STORAGE_ERROR],
    [new ConfigError('bad config'), 'ConfigError', ERROR_CODES.CONFIG_ERROR],
    [new UsageError('bad usage'), 'UsageError', ERROR_CODES.USAGE_ERROR],
  ] as const;
  for (const [error, name, code] of cases) {
    assert.ok(error instanceof AppError);
    assert.ok(error instanceof Error);
    assert.equal(error.name, name);
    assert.equal(error.code, code);
    assert.equal(error.toString(), `${name} [${code}]: ${error.message}`);
  }
});

test('AppError freezes a defensive copy of details', () => {
  const details = { field: 'title', count: 2 };
  const error = new AppError(ERROR_CODES.STORAGE_ERROR, 'failed', details);
  details.field = 'mutated';
  assert.equal(error.details.field, 'title');
  assert.ok(Object.isFrozen(error.details));
  assert.throws(() => {
    (error.details as Record<string, unknown>).field = 'nope';
  }, TypeError);

  const nonObject = new AppError(ERROR_CODES.STORAGE_ERROR, 'failed', null as unknown as Record<string, unknown>);
  assert.deepEqual(nonObject.details, {});
  assert.ok(Object.isFrozen(nonObject.details));

  const arrayDetails = new AppError(ERROR_CODES.STORAGE_ERROR, 'failed', [] as unknown as Record<string, unknown>);
  assert.deepEqual(arrayDetails.details, {});
});

test('AppError.toJSON serializes safely and includes cause messages only', () => {
  const plain = new ValidationError('bad title', { field: 'title' });
  assert.deepEqual(plain.toJSON(), {
    name: 'ValidationError',
    code: 'VALIDATION_ERROR',
    message: 'bad title',
    details: { field: 'title' },
  });
  assert.equal('cause' in plain.toJSON(), false);
  assert.equal('stack' in plain.toJSON(), false);

  const root = new Error('disk unavailable');
  const wrapped = new StorageError('write failed', { path: 'notes.json' }, { cause: root });
  assert.equal(wrapped.cause, root);
  assert.deepEqual(wrapped.toJSON(), {
    name: 'StorageError',
    code: 'STORAGE_ERROR',
    message: 'write failed',
    details: { path: 'notes.json' },
    cause: 'disk unavailable',
  });
  assert.deepEqual(JSON.parse(JSON.stringify(wrapped)), wrapped.toJSON());

  const stringCause = new ConfigError('bad config', {}, { cause: 'syntax error' });
  assert.equal(stringCause.toJSON().cause, 'syntax error');
});

test('isAppError and isAppErrorCode guard values correctly', () => {
  assert.equal(isAppError(new ValidationError('x')), true);
  assert.equal(isAppError(new Error('x')), false);
  assert.equal(isAppError({ code: 'VALIDATION_ERROR' }), false);
  assert.equal(isAppError(null), false);

  for (const code of ALL_ERROR_CODES) {
    assert.equal(isAppErrorCode(code), true);
  }
  assert.equal(isAppErrorCode('UNKNOWN'), false);
  assert.equal(isAppErrorCode(UNKNOWN_ERROR_CODE), false);
  assert.equal(isAppErrorCode(42), false);
  assert.equal(isAppErrorCode(null), false);
});

test('getErrorMessage extracts messages from any thrown value', () => {
  assert.equal(getErrorMessage(new Error('boom')), 'boom');
  assert.equal(getErrorMessage('plain text'), 'plain text');
  assert.equal(getErrorMessage(''), '');
  assert.equal(getErrorMessage({ a: 1 }), '{"a":1}');
  assert.equal(getErrorMessage(null), 'null');
  assert.equal(getErrorMessage(undefined), 'undefined');
  assert.equal(getErrorMessage(42), '42');

  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.equal(getErrorMessage(circular), '[object Object]');
});

test('getErrorCode reads string codes from error-like objects', () => {
  assert.equal(getErrorCode(new ValidationError('x')), 'VALIDATION_ERROR');
  assert.equal(getErrorCode(Object.assign(new Error('io'), { code: 'ENOENT' })), 'ENOENT');
  assert.equal(getErrorCode({ code: 'EACCES' }), 'EACCES');
  assert.equal(getErrorCode({ code: 5 }), undefined);
  assert.equal(getErrorCode('ENOENT'), undefined);
  assert.equal(getErrorCode(null), undefined);
  assert.equal(getErrorCode(new Error('no code')), undefined);
});

test('toAppError preserves existing AppErrors and wraps other values', () => {
  const existing = new NotFoundError('missing');
  assert.equal(toAppError(existing), existing);

  const root = new TypeError('bad shape');
  const wrapped = toAppError(root, ERROR_CODES.VALIDATION_ERROR, 'Invalid input');
  assert.ok(wrapped instanceof AppError);
  assert.equal(wrapped.code, 'VALIDATION_ERROR');
  assert.equal(wrapped.message, 'Invalid input: bad shape');
  assert.equal(wrapped.details.causeType, 'object');
  assert.equal(wrapped.cause, root);

  const empty = toAppError('', ERROR_CODES.CONFIG_ERROR, 'Config failed');
  assert.equal(empty.message, 'Config failed');
  assert.equal(empty.details.causeType, 'string');
  assert.equal(empty.cause, '');

  const nullCase = toAppError(null);
  assert.equal(nullCase.code, 'STORAGE_ERROR');
  assert.equal(nullCase.message, 'Unexpected error: null');
  assert.equal(nullCase.details.causeType, 'null');

  const arrayCase = toAppError([1, 2], ERROR_CODES.USAGE_ERROR, 'Bad args');
  assert.equal(arrayCase.message, 'Bad args: [1,2]');
  assert.equal(arrayCase.details.causeType, 'array');
});

test('serializeError produces JSON-safe output for unknown values', () => {
  assert.deepEqual(serializeError(new TypeError('bad')), {
    name: 'TypeError',
    code: UNKNOWN_ERROR_CODE,
    message: 'bad',
    details: {},
  });
  assert.deepEqual(serializeError('oops'), {
    name: 'Error',
    code: UNKNOWN_ERROR_CODE,
    message: 'oops',
    details: {},
  });
  assert.deepEqual(serializeError({ reason: 'why' }), {
    name: 'Error',
    code: UNKNOWN_ERROR_CODE,
    message: '{"reason":"why"}',
    details: {},
  });

  const appError = new ConfigError('invalid config', { field: 'version' });
  assert.deepEqual(serializeError(appError), appError.toJSON());
});
