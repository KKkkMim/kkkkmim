import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, StorageError } from '../../src/core/errors.ts';
import {
  IoTimeoutError,
  RETRYABLE_IO_CODES,
  classifyIoError,
  createConfigError,
  createStorageError,
  errnoError,
  ioErrorHint,
  isRetryableIoError,
  toStorageError,
} from '../../src/io/errors.ts';

test('classifyIoError maps errno codes to stable kinds and retry hints', () => {
  const cases: Array<[string, string, boolean]> = [
    ['ENOENT', 'not-found', false],
    ['EACCES', 'permission', true],
    ['EPERM', 'permission', true],
    ['EROFS', 'permission', false],
    ['EBUSY', 'busy', true],
    ['EAGAIN', 'busy', true],
    ['ETXTBSY', 'busy', true],
    ['EMFILE', 'busy', true],
    ['ENFILE', 'busy', true],
    ['ENOSPC', 'no-space', false],
    ['EDQUOT', 'no-space', false],
    ['EISDIR', 'is-directory', false],
    ['ENOTDIR', 'not-directory', false],
    ['EINVAL', 'invalid-path', false],
    ['ENAMETOOLONG', 'invalid-path', false],
    ['ELOOP', 'invalid-path', false],
    ['EXDEV', 'invalid-path', false],
    ['ETIMEDOUT', 'timeout', false],
    ['ABORT_ERR', 'aborted', false],
    ['ECANCELED', 'aborted', false],
  ];
  for (const [code, kind, retryable] of cases) {
    assert.deepEqual(classifyIoError(errnoError(code, 'boom')), { kind, retryable }, code);
    assert.equal(isRetryableIoError(errnoError(code, 'boom')), retryable, code);
  }
  assert.ok(RETRYABLE_IO_CODES.includes('EBUSY'));
  assert.ok(!RETRYABLE_IO_CODES.includes('ENOENT'));
  assert.ok(Object.isFrozen(RETRYABLE_IO_CODES));
});

test('classifyIoError handles timeouts, aborts and unknown values', () => {
  const timeout = new IoTimeoutError('rename', 250);
  assert.equal(timeout.name, 'IoTimeoutError');
  assert.equal(timeout.code, 'ETIMEDOUT');
  assert.equal(timeout.operation, 'rename');
  assert.equal(timeout.timeoutMs, 250);
  assert.match(timeout.message, /timed out after 250ms/);
  assert.deepEqual(classifyIoError(timeout), { kind: 'timeout', retryable: false });

  const abort = new Error('aborted');
  abort.name = 'AbortError';
  assert.deepEqual(classifyIoError(abort), { kind: 'aborted', retryable: false });

  assert.deepEqual(classifyIoError(new Error('plain')), { kind: 'unknown', retryable: false });
  assert.deepEqual(classifyIoError('text'), { kind: 'unknown', retryable: false });
  assert.deepEqual(classifyIoError(null), { kind: 'unknown', retryable: false });
  assert.deepEqual(classifyIoError(Object.assign(new Error('x'), { code: 'EWHATEVER' })), {
    kind: 'unknown',
    retryable: false,
  });
  assert.deepEqual(classifyIoError(Object.assign(new Error('x'), { code: 7 })), {
    kind: 'unknown',
    retryable: false,
  });
  assert.equal(isRetryableIoError(new IoTimeoutError('write', 10)), false);
});

test('ioErrorHint returns guidance for classified kinds only', () => {
  assert.equal(ioErrorHint(errnoError('ENOENT', 'missing')), 'verify the path exists before accessing it');
  assert.equal(ioErrorHint(errnoError('ENOSPC', 'full')), 'free disk space and retry');
  assert.match(ioErrorHint(new IoTimeoutError('read', 5)) ?? '', /did not finish in time/);
  assert.equal(ioErrorHint(new Error('plain')), undefined);
  const abort = new Error('cancelled');
  abort.name = 'AbortError';
  assert.equal(ioErrorHint(abort), undefined);
});

test('errnoError builds synthetic errno errors without duplicating the code', () => {
  const prefixed = errnoError('ENOENT', 'missing file');
  assert.equal(prefixed.code, 'ENOENT');
  assert.equal(prefixed.message, 'ENOENT: missing file');

  const alreadyTagged = errnoError('EBUSY', 'EBUSY: resource busy');
  assert.equal(alreadyTagged.message, 'EBUSY: resource busy');
  assert.ok(prefixed instanceof Error);
});

test('createStorageError maps details, cause and extra fields', () => {
  const root = errnoError('EACCES', 'permission denied');
  const error = createStorageError(root, 'Unable to write notes', {
    operation: 'write',
    filePath: 'notes.json',
  });
  assert.ok(error instanceof StorageError);
  assert.equal(error.code, 'STORAGE_ERROR');
  assert.equal(error.message, 'Unable to write notes');
  assert.equal(error.cause, root);
  assert.deepEqual(error.details, {
    operation: 'write',
    filePath: 'notes.json',
    kind: 'permission',
    retryable: true,
    code: 'EACCES',
    hint: 'check file system permissions for the path',
  });

  const withExtras = createStorageError(
    errnoError('ENOSPC', 'disk full'),
    'Write failed',
    { operation: 'write', filePath: 'notes.json' },
    { attempt: 2, ignored: undefined },
  );
  assert.equal(withExtras.details.attempt, 2);
  assert.equal('ignored' in withExtras.details, false);
  assert.equal(withExtras.details.kind, 'no-space');
  assert.equal(withExtras.details.retryable, false);
});

test('createStorageError respects context overrides and undefined causes', () => {
  const root = errnoError('EBUSY', 'locked');
  const overridden = createStorageError(root, 'Invalid data', {
    operation: 'parse',
    filePath: 'notes.json',
    kind: 'invalid-data',
    code: 'EINVAL',
    hint: 'custom hint',
  });
  assert.deepEqual(overridden.details, {
    operation: 'parse',
    filePath: 'notes.json',
    kind: 'invalid-data',
    retryable: false,
    code: 'EINVAL',
    hint: 'custom hint',
  });
  assert.equal(overridden.cause, root);

  const noCode = createStorageError(undefined, 'Failed', {
    operation: 'stat',
    filePath: 'notes.json',
  });
  assert.deepEqual(noCode.details, {
    operation: 'stat',
    filePath: 'notes.json',
    kind: 'unknown',
    retryable: false,
  });
  assert.equal(noCode.cause, undefined);
  assert.equal('code' in noCode.details, false);
  assert.equal('hint' in noCode.details, false);
});

test('createConfigError builds ConfigError instances with mapped details', () => {
  const root = new SyntaxError('Unexpected token');
  const error = createConfigError(root, 'Configuration is not valid JSON', {
    operation: 'parse',
    filePath: 'config.json',
    kind: 'invalid-data',
  });
  assert.ok(error instanceof ConfigError);
  assert.equal(error.code, 'CONFIG_ERROR');
  assert.equal(error.name, 'ConfigError');
  assert.equal(error.cause, root);
  assert.deepEqual(error.details, {
    operation: 'parse',
    filePath: 'config.json',
    kind: 'invalid-data',
    retryable: false,
    hint: 'check the file contents for malformed JSON or records',
  });
});

test('toStorageError preserves existing StorageErrors and wraps others', () => {
  const existing = new StorageError('already mapped', { kind: 'no-space' });
  assert.equal(toStorageError(existing, 'notes.json', 'Fallback'), existing);

  const root = errnoError('EACCES', 'denied');
  const wrapped = toStorageError(root, 'notes.json', 'Unable to write');
  assert.ok(wrapped instanceof StorageError);
  assert.equal(wrapped.message, 'Unable to write: EACCES: denied');
  assert.equal(wrapped.cause, root);
  assert.equal(wrapped.details.operation, 'write');
  assert.equal(wrapped.details.filePath, 'notes.json');
  assert.equal(wrapped.details.kind, 'permission');
  assert.equal(wrapped.details.retryable, true);

  const readWrapped = toStorageError(new Error('bad fd'), 'notes.json', 'Unable to read', 'read');
  assert.equal(readWrapped.message, 'Unable to read: bad fd');
  assert.equal(readWrapped.details.operation, 'read');
  assert.equal(readWrapped.details.kind, 'unknown');
  assert.equal(readWrapped.details.retryable, false);
});
