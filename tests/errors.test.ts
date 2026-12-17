import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_ERROR_CODES,
  AppError,
  ConfigError,
  ERROR_CODES,
  NotFoundError,
  StorageError,
  UsageError,
  ValidationError,
  getErrorCode,
  getErrorMessage,
  isAppError,
  isAppErrorCode,
  serializeError,
  toAppError,
} from '../src/core/errors.ts';
import { getErrorCode as utilGetErrorCode, getErrorMessage as utilGetErrorMessage } from '../src/utils/errors.ts';

test('error codes are stable, unique and frozen', () => {
  assert.equal(Object.isFrozen(ERROR_CODES), true);
  assert.equal(ERROR_CODES.VALIDATION_ERROR, 'VALIDATION_ERROR');
  assert.equal(ERROR_CODES.NOT_FOUND, 'NOT_FOUND');
  assert.equal(ERROR_CODES.STORAGE_ERROR, 'STORAGE_ERROR');
  assert.equal(ERROR_CODES.CONFIG_ERROR, 'CONFIG_ERROR');
  assert.equal(ERROR_CODES.USAGE_ERROR, 'USAGE_ERROR');
  assert.equal(new Set(ALL_ERROR_CODES).size, ALL_ERROR_CODES.length);
  assert.equal(isAppErrorCode('NOT_FOUND'), true);
  assert.equal(isAppErrorCode('UNKNOWN'), false);
  assert.equal(isAppErrorCode(42), false);
});

test('AppError subclasses expose distinct names, codes and prototypes', () => {
  const cases: Array<[AppError, string, string]> = [
    [new ValidationError('bad input'), 'ValidationError', 'VALIDATION_ERROR'],
    [new NotFoundError('missing'), 'NotFoundError', 'NOT_FOUND'],
    [new StorageError('disk'), 'StorageError', 'STORAGE_ERROR'],
    [new ConfigError('config'), 'ConfigError', 'CONFIG_ERROR'],
    [new UsageError('usage'), 'UsageError', 'USAGE_ERROR'],
  ];
  for (const [error, name, code] of cases) {
    assert.equal(error instanceof Error, true);
    assert.equal(error instanceof AppError, true);
    assert.equal(isAppError(error), true);
    assert.equal(error.name, name);
    assert.equal(error.code, code);
    assert.equal(error.toString(), `${name} [${code}]: ${error.message}`);
    assert.equal(Object.isFrozen(error.details), true);
  }
});

test('AppError keeps structured details and cause without leaking them in message', () => {
  const cause = new Error('disk full');
  const error = new StorageError('Unable to write notes', { filePath: 'notes.json' }, { cause });
  assert.equal(error.message, 'Unable to write notes');
  assert.equal(error.details.filePath, 'notes.json');
  assert.equal(error.cause, cause);

  const json = error.toJSON();
  assert.equal(json.name, 'StorageError');
  assert.equal(json.code, 'STORAGE_ERROR');
  assert.equal(json.message, 'Unable to write notes');
  assert.deepEqual(json.details, { filePath: 'notes.json' });
  assert.equal(json.cause, 'disk full');
  assert.equal(JSON.parse(JSON.stringify(error)).code, 'STORAGE_ERROR');

  const plain = new ValidationError('bad value', { received: 'number' }).toJSON();
  assert.equal(plain.cause, undefined);
  assert.deepEqual(plain.details, { received: 'number' });
});

test('AppError defensively copies and freezes details', () => {
  const source = { field: 'title' };
  const error = new ValidationError('bad', source);
  source.field = 'mutated';
  assert.equal(error.details.field, 'title');
  assert.throws(() => {
    (error.details as Record<string, unknown>).field = 'nope';
  }, TypeError);
  const nonObject = new ValidationError('bad', 'not-an-object' as unknown as Record<string, unknown>);
  assert.deepEqual(nonObject.details, {});
});

test('isAppError and isAppErrorCode reject look-alike objects and primitives', () => {
  assert.equal(isAppError({ code: 'NOT_FOUND', message: 'fake' }), false);
  assert.equal(isAppError(null), false);
  assert.equal(isAppError('NOT_FOUND'), false);
  assert.equal(isAppError(new Error('plain')), false);
});

test('getErrorMessage and getErrorCode handle errors and arbitrary thrown values', () => {
  assert.equal(getErrorMessage(new Error('boom')), 'boom');
  assert.equal(getErrorMessage('plain text'), 'plain text');
  assert.equal(getErrorMessage({ code: 'EACCES' }), '{"code":"EACCES"}');
  assert.equal(getErrorMessage(42), '42');

  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.equal(typeof getErrorMessage(circular), 'string');

  assert.equal(getErrorCode({ code: 'ENOENT' }), 'ENOENT');
  assert.equal(getErrorCode({ code: 7 }), undefined);
  assert.equal(getErrorCode(new Error('no code')), undefined);
  assert.equal(getErrorCode(null), undefined);
});

test('utils/errors re-exports the centralized helpers', () => {
  assert.equal(utilGetErrorCode, getErrorCode);
  assert.equal(utilGetErrorMessage, getErrorMessage);
});

test('toAppError passes through AppErrors and wraps foreign errors with a cause', () => {
  const existing = new NotFoundError('missing');
  assert.equal(toAppError(existing), existing);

  const original = new Error('EIO: bad sector');
  const wrapped = toAppError(original, 'STORAGE_ERROR', 'Unable to read notes');
  assert.equal(wrapped instanceof AppError, true);
  assert.equal(wrapped.code, 'STORAGE_ERROR');
  assert.equal(wrapped.message, 'Unable to read notes: EIO: bad sector');
  assert.equal(wrapped.cause, original);

  const unknown = toAppError(null, 'USAGE_ERROR');
  assert.equal(unknown.code, 'USAGE_ERROR');
  assert.equal(unknown.message, 'Unexpected error: null');
  assert.equal(unknown.details.causeType, 'null');
});

test('serializeError produces JSON-safe payloads for any thrown value', () => {
  const app = new StorageError('write failed', { filePath: 'a.json' });
  assert.deepEqual(serializeError(app), app.toJSON());

  const plain = serializeError(new TypeError('not a function'));
  assert.equal(plain.name, 'TypeError');
  assert.equal(plain.code, 'UNKNOWN_ERROR');
  assert.equal(plain.message, 'not a function');
  assert.deepEqual(plain.details, {});

  const primitive = serializeError('oops');
  assert.equal(primitive.name, 'Error');
  assert.equal(primitive.message, 'oops');
  assert.equal(typeof JSON.stringify(serializeError(primitive)), 'string');
});
