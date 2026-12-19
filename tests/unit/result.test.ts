import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  type Result,
} from '../../src/io/result.ts';

test('ok and err construct frozen results with type guards', () => {
  const success = ok(42);
  assert.deepEqual(success, { ok: true, value: 42 });
  assert.ok(Object.isFrozen(success));
  assert.equal(isOk(success), true);
  assert.equal(isErr(success), false);

  const failure = err(new Error('nope'));
  assert.equal(failure.ok, false);
  assert.ok(Object.isFrozen(failure));
  assert.equal(isOk(failure), false);
  assert.equal(isErr(failure), true);
});

test('mapResult transforms success values and leaves errors untouched', () => {
  const error = new Error('kept');
  const success = mapResult(ok(2), (value) => value * 3);
  assert.deepEqual(success, { ok: true, value: 6 });

  const failure = mapResult(err(error), (value: number) => value * 3);
  assert.equal(failure.ok, false);
  assert.equal(isErr(failure) && failure.error, error);
});

test('mapError transforms errors and leaves successes untouched', () => {
  const success = ok('value');
  assert.equal(mapError(success, (error: Error) => error.message), success);

  const mapped = mapError(err(new Error('boom')), (error) => `wrapped: ${error.message}`);
  assert.deepEqual(mapped, { ok: false, error: 'wrapped: boom' });
});

test('unwrapOr, unwrapResult and getResultError extract values and errors', () => {
  const error = new Error('stored');
  const success: Result<number, Error> = ok(7);
  const failure: Result<number, Error> = err(error);

  assert.equal(unwrapOr(success, 0), 7);
  assert.equal(unwrapOr(failure, 0), 0);
  assert.equal(unwrapResult(success), 7);
  assert.throws(() => unwrapResult(failure), (thrown: unknown) => thrown === error);

  assert.equal(getResultError(success), undefined);
  assert.equal(getResultError(failure), error);
});

test('tryResult captures sync and async work into a Result', async () => {
  const syncSuccess = await tryResult(() => 5, (error) => String(error));
  assert.deepEqual(syncSuccess, { ok: true, value: 5 });

  const asyncSuccess = await tryResult(async () => 'done', (error) => String(error));
  assert.deepEqual(asyncSuccess, { ok: true, value: 'done' });

  const syncFailure = await tryResult(
    () => {
      throw new Error('sync boom');
    },
    (error) => `mapped: ${error instanceof Error ? error.message : String(error)}`,
  );
  assert.deepEqual(syncFailure, { ok: false, error: 'mapped: sync boom' });

  const asyncFailure = await tryResult(
    async () => {
      throw 'async boom';
    },
    (error) => `mapped: ${String(error)}`,
  );
  assert.deepEqual(asyncFailure, { ok: false, error: 'mapped: async boom' });
});

test('tryResult lets mapper failures propagate', async () => {
  await assert.rejects(
    tryResult(
      () => {
        throw new Error('work failed');
      },
      () => {
        throw new Error('mapper failed');
      },
    ),
    /mapper failed/,
  );
});
