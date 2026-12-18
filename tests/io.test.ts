import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { resolveDataDir } from '../src/cli/context.ts';
import type { ParsedInvocation } from '../src/cli/args.ts';
import { ConfigError, StorageError, ValidationError, getErrorCode } from '../src/core/errors.ts';
import type { AppConfig } from '../src/core/config.ts';
import type { Note } from '../src/core/note.ts';
import { createNote } from '../src/core/note.ts';
import { atomicWriteFile, atomicWriteFileResult } from '../src/io/atomic.ts';
import {
  DEFAULT_CONFIG_PATH,
  loadConfig,
  loadConfigResult,
  loadDefaultConfigResult,
} from '../src/io/config.ts';
import {
  IoTimeoutError,
  classifyIoError,
  createConfigError,
  createStorageError,
  errnoError,
  ioErrorHint,
  isRetryableIoError,
  toStorageError,
} from '../src/io/errors.ts';
import type { IoErrorKind } from '../src/io/errors.ts';
import {
  FileNoteStore,
  STORE_FORMAT_VERSION,
} from '../src/io/file-store.ts';
import {
  isPathWithinBase,
  requireFilePath,
  resolveFilePath,
  resolveWithinBase,
} from '../src/io/paths.ts';
import { readUtf8FileBounded } from '../src/io/read.ts';
import {
  err,
  getResultError,
  isErr,
  isOk,
  mapError,
  mapResult,
  ok,
  tryResult,
  unwrapOr,
  unwrapResult,
} from '../src/io/result.ts';
import {
  DEFAULT_IO_RETRIES,
  DEFAULT_IO_RETRY_DELAY_MS,
  DEFAULT_IO_TIMEOUT_MS,
  normalizeIoOptions,
  withRetry,
  withTimeout,
} from '../src/io/runtime.ts';
import type { IoRuntimeOptions } from '../src/io/runtime.ts';
import { makeConfig } from './fixtures.ts';

const NOW = new Date('2026-12-18T07:00:00.000Z');

function makeNote(id: string, title: string): Note {
  return createNote({ title, body: 'body text', tags: ['io'] }, { id, now: NOW });
}

async function tempDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'kkkkmim-io-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('classifyIoError maps errno codes to stable kinds and retry hints', () => {
  const cases: ReadonlyArray<readonly [string, IoErrorKind, boolean]> = [
    ['ENOENT', 'not-found', false],
    ['EACCES', 'permission', true],
    ['EPERM', 'permission', true],
    ['EBUSY', 'busy', true],
    ['EAGAIN', 'busy', true],
    ['ENOSPC', 'no-space', false],
    ['EISDIR', 'is-directory', false],
    ['ENOTDIR', 'not-directory', false],
    ['EINVAL', 'invalid-path', false],
    ['ETIMEDOUT', 'timeout', false],
    ['EUNKNOWN', 'unknown', false],
  ];
  for (const [code, kind, retryable] of cases) {
    const error = errnoError(code, 'boom');
    assert.equal(error.code, code);
    assert.match(error.message, new RegExp(code));
    assert.deepEqual(classifyIoError(error), { kind, retryable }, code);
    assert.equal(isRetryableIoError(error), retryable, code);
  }

  assert.deepEqual(classifyIoError('not an error'), { kind: 'unknown', retryable: false });
  assert.deepEqual(classifyIoError(new Error('plain')), { kind: 'unknown', retryable: false });

  const aborted = new Error('aborted');
  aborted.name = 'AbortError';
  assert.deepEqual(classifyIoError(aborted), { kind: 'aborted', retryable: false });

  const timeout = new IoTimeoutError('read notes', 25);
  assert.equal(timeout.code, 'ETIMEDOUT');
  assert.equal(timeout.name, 'IoTimeoutError');
  assert.equal(timeout.operation, 'read notes');
  assert.equal(timeout.timeoutMs, 25);
  assert.match(timeout.message, /timed out after 25ms/);
  assert.deepEqual(classifyIoError(timeout), { kind: 'timeout', retryable: false });

  assert.match(ioErrorHint(errnoError('EBUSY', 'busy')) ?? '', /another process/);
  assert.match(ioErrorHint(errnoError('ENOENT', 'missing')) ?? '', /path exists/);
  assert.equal(ioErrorHint(errnoError('EUNKNOWN', 'x')), undefined);
});

test('error builders attach structured details, hints and causes', () => {
  const cause = errnoError('ENOSPC', 'no space left on device');
  const storage = createStorageError(
    cause,
    'Failed to write notes file',
    { operation: 'write', filePath: '/tmp/notes.json' },
    { bytes: 12, ignored: undefined },
  );
  assert.ok(storage instanceof StorageError);
  assert.equal(storage.details.operation, 'write');
  assert.equal(storage.details.filePath, '/tmp/notes.json');
  assert.equal(storage.details.kind, 'no-space');
  assert.equal(storage.details.retryable, false);
  assert.equal(storage.details.code, 'ENOSPC');
  assert.equal(storage.details.hint, 'free disk space and retry');
  assert.equal(storage.details.bytes, 12);
  assert.equal('ignored' in storage.details, false);
  assert.equal(Object.isFrozen(storage.details), true);
  assert.equal(storage.cause, cause);

  const config = createConfigError(
    new Error('syntax'),
    'Configuration file is not valid JSON',
    { operation: 'parse', filePath: 'x.json', kind: 'invalid-data', hint: 'fix json' },
  );
  assert.ok(config instanceof ConfigError);
  assert.equal(config.details.kind, 'invalid-data');
  assert.equal(config.details.hint, 'fix json');
  assert.equal(config.details.retryable, false);
  assert.equal(config.details.operation, 'parse');

  const existing = new StorageError('already mapped');
  assert.equal(toStorageError(existing, 'x', 'fallback'), existing);
  const wrapped = toStorageError(errnoError('ENOENT', 'missing'), 'x.json', 'Failed to read', 'read');
  assert.ok(wrapped instanceof StorageError);
  assert.match(wrapped.message, /^Failed to read: ENOENT: missing$/);
  assert.equal(wrapped.details.kind, 'not-found');
  assert.equal(wrapped.details.operation, 'read');
  assert.equal(wrapped.details.retryable, false);
});

test('result helpers support construction, mapping and exception capture', async () => {
  const success = ok(2);
  assert.equal(isOk(success), true);
  assert.equal(isErr(success), false);
  assert.equal(Object.isFrozen(success), true);
  assert.equal(getResultError(success), undefined);
  assert.equal(unwrapOr(success, 0), 2);
  assert.equal(unwrapResult(success), 2);

  const failure = err('bad');
  assert.equal(isOk(failure), false);
  assert.equal(isErr(failure), true);
  assert.equal(getResultError(failure), 'bad');
  assert.equal(unwrapOr(failure, 0), 0);
  assert.throws(
    () => unwrapResult(failure),
    (error: unknown) => error === 'bad',
  );

  assert.equal(unwrapOr(mapResult(success, (value) => value * 3), 0), 6);
  assert.equal(isErr(mapResult(err('nope' as const), (value: string) => value.length)), true);
  assert.equal(getResultError(mapError(failure, (error) => error.toUpperCase())), 'BAD');
  assert.equal(unwrapOr(mapError(success, () => 'never' as const), 0), 2);

  const captured = await tryResult(
    async () => {
      throw new Error('captured');
    },
    (error) => `mapped:${(error as Error).message}`,
  );
  assert.equal(captured.ok, false);
  if (!captured.ok) assert.equal(captured.error, 'mapped:captured');

  const syncCaptured = await tryResult(
    () => {
      throw errnoError('ENOENT', 'missing');
    },
    classifyIoError,
  );
  assert.equal(syncCaptured.ok, false);
  if (!syncCaptured.ok) assert.deepEqual(syncCaptured.error, { kind: 'not-found', retryable: false });

  const fine = await tryResult(async () => 42, () => 'unused');
  assert.equal(unwrapOr(fine, 0), 42);
});

test('normalizeIoOptions fills defaults and rejects malformed options', () => {
  const defaults = normalizeIoOptions(undefined);
  assert.deepEqual(defaults, {
    timeoutMs: DEFAULT_IO_TIMEOUT_MS,
    retries: DEFAULT_IO_RETRIES,
    retryDelayMs: DEFAULT_IO_RETRY_DELAY_MS,
  });
  assert.equal(Object.isFrozen(defaults), true);

  const custom = normalizeIoOptions({ timeoutMs: 100, retries: 0, retryDelayMs: 0 }, 'test', ['extra']);
  assert.deepEqual(custom, { timeoutMs: 100, retries: 0, retryDelayMs: 0 });
  assert.doesNotThrow(() => normalizeIoOptions({ extra: true } as never, 'test', ['extra']));

  assert.throws(() => normalizeIoOptions({ timeoutMs: 0 }), ValidationError);
  assert.throws(() => normalizeIoOptions({ timeoutMs: 1.5 }), /must be an integer/);
  assert.throws(() => normalizeIoOptions({ timeoutMs: 999_999 }), /between 1 and 120000/);
  assert.throws(() => normalizeIoOptions({ retries: -1 }), /between 0 and 5/);
  assert.throws(() => normalizeIoOptions({ retries: 99 }), /between 0 and 5/);
  assert.throws(() => normalizeIoOptions({ retryDelayMs: 99_999 }), /between 0 and 5000/);
  assert.throws(() => normalizeIoOptions({ bogus: 1 } as never), /unknown option/);
  assert.throws(() => normalizeIoOptions(null as never), /must be an object/);
  assert.throws(() => normalizeIoOptions([] as never), /must be an object/);
});

test('withTimeout resolves fast work and rejects slow work with IoTimeoutError', async () => {
  assert.equal(await withTimeout(Promise.resolve('done'), 50, 'fast'), 'done');
  assert.equal(await withTimeout(Promise.resolve('unbounded'), 0, 'disabled'), 'unbounded');

  const never = new Promise<string>(() => undefined);
  await assert.rejects(
    withTimeout(never, 10, 'slow-read'),
    (error: unknown) => {
      assert.ok(error instanceof IoTimeoutError);
      assert.equal(error.code, 'ETIMEDOUT');
      assert.equal(error.operation, 'slow-read');
      assert.equal(error.timeoutMs, 10);
      return true;
    },
  );

  const late = new Promise<string>((_resolve, reject) => {
    setTimeout(() => reject(new Error('late boom')), 20);
  });
  await assert.rejects(withTimeout(late, 5, 'late'), IoTimeoutError);
  // Allow the late rejection to fire; it must be observed, not unhandled.
  await new Promise((done) => {
    setTimeout(done, 35);
  });
});

test('withRetry retries transient failures and stops on permanent errors', async () => {
  const options: IoRuntimeOptions = { timeoutMs: 100, retries: 2, retryDelayMs: 0 };

  let attempts = 0;
  const recovered = await withRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) throw errnoError('EBUSY', 'resource busy');
      return 'ok';
    },
    options,
    'retry-test',
  );
  assert.equal(recovered, 'ok');
  assert.equal(attempts, 3);

  attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts += 1;
        throw errnoError('EBUSY', 'still busy');
      },
      options,
      'retry-exhausted',
    ),
    (error: unknown) => getErrorCode(error) === 'EBUSY',
  );
  assert.equal(attempts, 3);

  attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts += 1;
        throw errnoError('ENOENT', 'missing');
      },
      options,
      'no-retry',
    ),
    (error: unknown) => getErrorCode(error) === 'ENOENT',
  );
  assert.equal(attempts, 1);

  attempts = 0;
  const noRetries = await withRetry(
    async () => {
      attempts += 1;
      return 'first';
    },
    { timeoutMs: 100, retries: 0, retryDelayMs: 0 },
    'zero-retries',
  );
  assert.equal(noRetries, 'first');
  assert.equal(attempts, 1);
});

test('isPathWithinBase accepts base and descendants and rejects escapes', () => {
  const base = resolve('sandbox-base');
  assert.equal(isPathWithinBase(base, base), true);
  assert.equal(isPathWithinBase(base, join(base, 'nested', 'notes.json')), true);
  assert.equal(isPathWithinBase(base, join(base, '..', 'outside.json')), false);
  assert.equal(isPathWithinBase(base, resolve('sandbox-base2', 'notes.json')), false);
  assert.equal(isPathWithinBase(base, resolve('elsewhere.json')), false);
  assert.equal(isPathWithinBase('', resolve('notes.json')), false);
  assert.equal(isPathWithinBase(base, ''), false);
  assert.equal(isPathWithinBase(base, `${base}\0evil`), false);
  assert.equal(isPathWithinBase(base, 42 as never), false);
  assert.equal(isPathWithinBase(null as never, base), false);
});

test('resolveWithinBase keeps segments inside the base directory', () => {
  const base = resolve('sandbox-root');
  assert.equal(resolveWithinBase(base, 'notes', 'data'), join(base, 'notes', 'data'));
  assert.equal(resolveWithinBase(base), base);

  assert.throws(
    () => resolveWithinBase(base, '..', 'outside'),
    (error: unknown) => error instanceof ValidationError && error.details.reason === 'path-traversal',
  );
  assert.throws(() => resolveWithinBase(base, resolve('elsewhere')), ValidationError);
  assert.throws(() => resolveWithinBase(base, 'bad\0segment'), /null bytes/);
  assert.throws(() => resolveWithinBase(base, 42 as never), /must be a string/);
  assert.throws(() => resolveWithinBase('   ', 'notes'), /baseDir must be a non-empty string/);
  assert.throws(() => resolveWithinBase('bad\0base', 'notes'), /null bytes/);
});

test('requireFilePath and resolveFilePath validate and constrain file paths', () => {
  assert.equal(requireFilePath('notes.json'), resolve('notes.json'));
  assert.throws(() => requireFilePath(''), /filePath must be a non-empty string/);
  assert.throws(() => requireFilePath('   '), /filePath must be a non-empty string/);
  assert.throws(() => requireFilePath('bad\0.json'), /null bytes/);
  assert.throws(() => requireFilePath(`${join('dir', 'nested')}${sep}`), /point to a file, not a directory/);

  const root = resolve('sandbox-root');
  assert.equal(resolveFilePath('nested/notes.json', root), join(root, 'nested', 'notes.json'));
  assert.equal(resolveFilePath(join(root, 'absolute.json'), root), join(root, 'absolute.json'));
  assert.equal(resolveFilePath('notes.json'), resolve('notes.json'));

  assert.throws(
    () => resolveFilePath('../escape.json', root),
    (error: unknown) => error instanceof ValidationError && error.details.reason === 'path-traversal',
  );
  assert.throws(() => resolveFilePath(resolve('elsewhere.json'), root), /escapes the allowed base directory/);
  assert.throws(() => resolveFilePath('notes.json', '   '), /rootDir must be a non-empty string/);
  assert.throws(() => resolveFilePath('notes.json', 'bad\0root'), /null bytes/);
});

test('readUtf8FileBounded distinguishes ok, missing, directory and too-large outcomes', async (t) => {
  const dir = await tempDir(t);
  const runtime: IoRuntimeOptions = { timeoutMs: 1_000, retries: 0, retryDelayMs: 0 };
  const filePath = join(dir, 'data.txt');
  await writeFile(filePath, 'hello', 'utf8');

  assert.deepEqual(
    await readUtf8FileBounded(filePath, { runtime, maxBytes: 5 }),
    { status: 'ok', text: 'hello', size: 5 },
  );
  assert.deepEqual(
    await readUtf8FileBounded(filePath, { runtime, maxBytes: 4 }),
    { status: 'too-large', size: 5, maxBytes: 4 },
  );
  assert.deepEqual(
    await readUtf8FileBounded(join(dir, 'missing.txt'), { runtime, maxBytes: 10 }),
    { status: 'missing' },
  );
  assert.deepEqual(await readUtf8FileBounded(dir, { runtime, maxBytes: 10 }), { status: 'directory' });
});

test('atomicWriteFile writes atomically, creates parents and leaves no temp files', async (t) => {
  const dir = await tempDir(t);
  const filePath = join(dir, 'deep', 'nested', 'data.txt');

  await atomicWriteFile(filePath, 'hello world', { sync: true });
  assert.equal(await readFile(filePath, 'utf8'), 'hello world');
  const parent = join(dir, 'deep', 'nested');
  assert.deepEqual(await readdir(parent), ['data.txt']);

  await atomicWriteFile(filePath, 'second version', { sync: false });
  assert.equal(await readFile(filePath, 'utf8'), 'second version');
  assert.deepEqual(await readdir(parent), ['data.txt']);

  const binaryPath = join(dir, 'bytes.bin');
  await atomicWriteFile(binaryPath, new Uint8Array([1, 2, 3]), { retries: 0, retryDelayMs: 0 });
  assert.deepEqual([...(await readFile(binaryPath))], [1, 2, 3]);
});

test('atomicWriteFile maps failures to StorageError and cleans up temp files', async (t) => {
  const dir = await tempDir(t);
  const targetDir = join(dir, 'occupied.json');
  await mkdir(targetDir);
  await writeFile(join(targetDir, 'marker'), 'keep', 'utf8');

  await assert.rejects(
    atomicWriteFile(targetDir, 'new content', { retries: 0, retryDelayMs: 0 }),
    (error: unknown) => {
      assert.ok(error instanceof StorageError);
      assert.equal(error.details.operation, 'write');
      assert.equal(error.details.filePath, targetDir);
      assert.equal(typeof error.details.kind, 'string');
      assert.equal(typeof error.details.retryable, 'boolean');
      assert.ok(error.cause !== undefined);
      assert.match(error.message, /Failed to write file at/);
      return true;
    },
  );
  assert.equal(await readFile(join(targetDir, 'marker'), 'utf8'), 'keep');
  assert.deepEqual(await readdir(dir), ['occupied.json']);
});

test('atomicWriteFileResult returns structured errors for invalid input', async (t) => {
  const dir = await tempDir(t);
  const filePath = join(dir, 'notes.json');

  const succeeded = await atomicWriteFileResult(filePath, 'content');
  assert.equal(succeeded.ok, true);
  if (succeeded.ok) assert.equal(succeeded.value, undefined);
  assert.equal(await readFile(filePath, 'utf8'), 'content');

  const emptyPath = await atomicWriteFileResult('   ', 'content');
  assert.equal(emptyPath.ok, false);
  if (!emptyPath.ok) {
    assert.ok(emptyPath.error instanceof StorageError);
    assert.equal(emptyPath.error.details.kind, 'invalid-path');
    assert.match(emptyPath.error.message, /non-empty string/);
  }

  const badData = await atomicWriteFileResult(filePath, 123 as never);
  assert.equal(badData.ok, false);
  if (!badData.ok) {
    assert.ok(badData.error instanceof StorageError);
    assert.equal(badData.error.details.kind, 'invalid-options');
  }

  const badOption = await atomicWriteFileResult(filePath, 'x', { bogus: true } as never);
  assert.equal(badOption.ok, false);
  if (!badOption.ok) {
    assert.ok(badOption.error instanceof StorageError);
    assert.equal(badOption.error.details.kind, 'invalid-options');
    assert.match(badOption.error.message, /unknown option/);
  }
});

test('loadConfigResult returns structured success and failure outcomes', async (t) => {
  const dir = await tempDir(t);
  const overridePath = join(dir, 'user.json');
  await writeFile(overridePath, JSON.stringify({ notes: { defaultListLimit: 4 } }), 'utf8');

  const okDefault = await loadDefaultConfigResult();
  assert.equal(okDefault.ok, true);
  if (okDefault.ok) assert.deepEqual(okDefault.value, makeConfig());

  const okConfig = await loadConfigResult(overridePath);
  assert.equal(okConfig.ok, true);
  if (okConfig.ok) {
    assert.equal(okConfig.value.notes.defaultListLimit, 4);
    assert.equal(Object.isFrozen(okConfig.value), true);
  }

  const plainDefault = await loadConfig(undefined, { timeoutMs: 2_000, maxBytes: 4_096 });
  assert.deepEqual(plainDefault, makeConfig());

  const missing = await loadConfigResult(join(dir, 'missing.json'));
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.ok(missing.error instanceof ConfigError);
    assert.match(missing.error.message, /Unable to read configuration file/);
    assert.match(missing.error.message, /\(ENOENT\)/);
    assert.equal(missing.error.details.kind, 'not-found');
    assert.equal(missing.error.details.code, 'ENOENT');
    assert.equal(missing.error.details.operation, 'read');
    assert.equal(missing.error.details.retryable, false);
    assert.equal(typeof missing.error.details.hint, 'string');
  }

  const invalidJsonPath = join(dir, 'broken.json');
  await writeFile(invalidJsonPath, '{ nope', 'utf8');
  const broken = await loadConfigResult(invalidJsonPath);
  assert.equal(broken.ok, false);
  if (!broken.ok) {
    assert.ok(broken.error instanceof ConfigError);
    assert.match(broken.error.message, /not valid JSON/);
    assert.equal(broken.error.details.kind, 'invalid-data');
    assert.equal(typeof broken.error.details.reason, 'string');
  }

  const asDirectory = await loadConfigResult(dir);
  assert.equal(asDirectory.ok, false);
  if (!asDirectory.ok) {
    assert.ok(asDirectory.error instanceof ConfigError);
    assert.match(asDirectory.error.message, /Unable to read configuration file/);
    assert.match(asDirectory.error.message, /\(EISDIR\)/);
    assert.equal(asDirectory.error.details.kind, 'is-directory');
  }
});

test('loadConfig enforces size limits, option validation and path checks', async (t) => {
  const dir = await tempDir(t);

  const tooLargeDefault = await loadDefaultConfigResult({ maxBytes: 8 });
  assert.equal(tooLargeDefault.ok, false);
  if (!tooLargeDefault.ok) {
    assert.ok(tooLargeDefault.error instanceof ConfigError);
    assert.match(tooLargeDefault.error.message, /too large/);
    assert.equal(tooLargeDefault.error.details.kind, 'too-large');
    assert.equal(tooLargeDefault.error.details.maxBytes, 8);
    assert.ok(
      typeof tooLargeDefault.error.details.size === 'number' &&
        tooLargeDefault.error.details.size > 8,
    );
  }

  const defaultStat = await stat(DEFAULT_CONFIG_PATH);
  const overridePath = join(dir, 'huge.json');
  await writeFile(
    overridePath,
    `{\n${' '.repeat(defaultStat.size + 512)}"notes":{}}\n`,
    'utf8',
  );
  const overrideLimit = defaultStat.size + 64;
  const tooLargeOverride = await loadConfigResult(overridePath, { maxBytes: overrideLimit });
  assert.equal(tooLargeOverride.ok, false);
  if (!tooLargeOverride.ok) {
    assert.equal(tooLargeOverride.error.details.kind, 'too-large');
    assert.equal(tooLargeOverride.error.details.maxBytes, overrideLimit);
  }

  const badTimeout = await loadConfigResult(undefined, { timeoutMs: 0 });
  assert.equal(badTimeout.ok, false);
  if (!badTimeout.ok) {
    assert.ok(badTimeout.error instanceof ConfigError);
    assert.match(badTimeout.error.message, /Invalid configuration IO options/);
    assert.equal(badTimeout.error.details.kind, 'invalid-options');
  }

  const badRetries = await loadConfigResult(undefined, { retries: 99 });
  assert.equal(badRetries.ok, false);
  if (!badRetries.ok) assert.match(badRetries.error.message, /Invalid configuration IO options/);

  const badMaxBytes = await loadConfigResult(undefined, { maxBytes: 0 });
  assert.equal(badMaxBytes.ok, false);
  if (!badMaxBytes.ok) assert.match(badMaxBytes.error.message, /maxBytes must be an integer/);

  const unknownOption = await loadConfigResult(undefined, { bogus: true } as never);
  assert.equal(unknownOption.ok, false);
  if (!unknownOption.ok) assert.match(unknownOption.error.message, /unknown option/);

  const nullOptions = await loadConfigResult(undefined, null as never);
  assert.equal(nullOptions.ok, false);
  if (!nullOptions.ok) assert.match(nullOptions.error.message, /Invalid configuration IO options/);

  const blankPath = await loadConfigResult('   ');
  assert.equal(blankPath.ok, false);
  if (!blankPath.ok) {
    assert.ok(blankPath.error instanceof ConfigError);
    assert.match(blankPath.error.message, /non-empty string/);
  }

  const nullPath = await loadConfigResult('bad\0path.json');
  assert.equal(nullPath.ok, false);
  if (!nullPath.ok) assert.match(nullPath.error.message, /null bytes/);

  const directoryLikePath = await loadConfigResult(`${dir}${sep}`);
  assert.equal(directoryLikePath.ok, false);
  if (!directoryLikePath.ok) {
    assert.match(directoryLikePath.error.message, /point to a file, not a directory/);
  }
});

test('FileNoteStore validates options and constrains paths to rootDir', async (t) => {
  const dir = await tempDir(t);
  const filePath = join(dir, 'notes.json');

  assert.throws(() => new FileNoteStore(filePath, undefined, { timeoutMs: 0 }), ValidationError);
  assert.throws(() => new FileNoteStore(filePath, undefined, { retries: -1 }), /between 0 and 5/);
  assert.throws(() => new FileNoteStore(filePath, undefined, { maxBytes: 0 }), /maxBytes/);
  assert.throws(() => new FileNoteStore(filePath, undefined, { maxBytes: 1.5 }), /maxBytes/);
  assert.throws(
    () => new FileNoteStore(filePath, undefined, { rootDir: '   ' }),
    /rootDir must be a non-empty string/,
  );
  assert.throws(() => new FileNoteStore(filePath, undefined, { rootDir: 'bad\0root' }), /null bytes/);
  assert.throws(() => new FileNoteStore(filePath, undefined, { bogus: 1 } as never), /unknown option/);
  assert.throws(() => new FileNoteStore(filePath, undefined, null as never), ValidationError);
  assert.throws(() => new FileNoteStore(`${filePath}${sep}`), /point to a file/);
  assert.throws(() => new FileNoteStore('bad\0path.json'), /null bytes/);

  assert.throws(
    () => new FileNoteStore('../outside.json', undefined, { rootDir: dir }),
    (error: unknown) => error instanceof ValidationError && error.details.reason === 'path-traversal',
  );
  assert.throws(
    () => new FileNoteStore(resolve(dir, '..', 'outside.json'), undefined, { rootDir: dir }),
    /escapes the allowed base directory/,
  );

  const nested = new FileNoteStore(join('nested', 'notes.json'), undefined, { rootDir: dir });
  assert.equal(nested.describe(), join(dir, 'nested', 'notes.json'));
  assert.equal(nested.options.rootDir, dir);
  assert.equal(nested.options.timeoutMs, DEFAULT_IO_TIMEOUT_MS);
  assert.equal(nested.options.retries, DEFAULT_IO_RETRIES);

  const inside = new FileNoteStore(filePath, undefined, { rootDir: dir });
  assert.equal(inside.describe(), filePath);
});

test('resolveDataDir rejects traversal and unsafe --data-dir values', () => {
  const home = resolve('sandbox-home');
  const invocation: ParsedInvocation = {
    command: 'list',
    positional: [],
    options: { tags: [] },
    json: false,
    help: false,
  };
  const config = makeConfig();
  assert.equal(resolveDataDir(invocation, config, { homeDir: home }), join(home, config.storage.directory));

  const unsafeConfig = {
    ...config,
    storage: { ...config.storage, directory: '../escape' },
  } as AppConfig;
  assert.throws(
    () => resolveDataDir(invocation, unsafeConfig, { homeDir: home }),
    (error: unknown) => error instanceof ValidationError && error.details.reason === 'path-traversal',
  );

  const withDataDir = (dataDir: string): ParsedInvocation => ({
    ...invocation,
    options: { ...invocation.options, dataDir },
  });
  assert.equal(
    resolveDataDir(withDataDir('./local'), config, { homeDir: home, cwd: home }),
    resolve(home, 'local'),
  );
  assert.throws(
    () => resolveDataDir(withDataDir('   '), config, { homeDir: home }),
    /--data-dir requires a non-empty path/,
  );
  assert.throws(
    () => resolveDataDir(withDataDir('bad\0dir'), config, { homeDir: home }),
    /--data-dir must not contain null bytes/,
  );
});

test('FileNoteStore reports structured read/write results and enforces limits', async (t) => {
  const dir = await tempDir(t);
  const filePath = join(dir, 'notes.json');
  const store = new FileNoteStore(filePath, undefined, {
    maxBytes: 4_096,
    retries: 0,
    retryDelayMs: 0,
  });
  const note = makeNote('n-io000001', 'Boundary note');

  const emptyRead = await store.readAllResult();
  assert.equal(emptyRead.ok, true);
  if (emptyRead.ok) assert.deepEqual(emptyRead.value, []);

  const written = await store.writeAllResult([note]);
  assert.equal(written.ok, true);
  const readBack = await store.readAllResult();
  assert.equal(readBack.ok, true);
  if (readBack.ok) assert.deepEqual(readBack.value, [note]);

  const rejected = await store.writeAllResult('nope' as unknown as Note[]);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.ok(rejected.error instanceof StorageError);
    assert.match(rejected.error.message, /notes must be an array/);
    assert.equal(rejected.error.details.operation, 'encode');
    assert.equal(rejected.error.details.filePath, filePath);
  }
  assert.deepEqual(await store.readAll(), [note]);

  const largePath = join(dir, 'large.json');
  await writeFile(largePath, JSON.stringify({ version: STORE_FORMAT_VERSION, notes: [note] }), 'utf8');
  const bounded = new FileNoteStore(largePath, undefined, {
    maxBytes: 32,
    retries: 0,
    retryDelayMs: 0,
  });
  const tooLarge = await bounded.readAllResult();
  assert.equal(tooLarge.ok, false);
  if (!tooLarge.ok) {
    assert.equal(tooLarge.error.details.kind, 'too-large');
    assert.equal(tooLarge.error.details.maxBytes, 32);
    assert.ok(
      typeof tooLarge.error.details.size === 'number' && tooLarge.error.details.size > 32,
    );
    assert.equal(tooLarge.error.details.operation, 'read');
    assert.match(tooLarge.error.message, /too large/);
  }

  const directoryPath = join(dir, 'as-dir.json');
  await mkdir(directoryPath);
  const directoryRead = await new FileNoteStore(directoryPath, undefined, {
    retries: 0,
    retryDelayMs: 0,
  }).readAllResult();
  assert.equal(directoryRead.ok, false);
  if (!directoryRead.ok) {
    assert.equal(directoryRead.error.details.kind, 'is-directory');
    assert.match(directoryRead.error.message, /Failed to read notes file/);
  }
});
