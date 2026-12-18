/**
 * Minimal, dependency-free `Result` type used at IO boundaries so adapters can
 * report structured outcomes instead of leaking raw exceptions to callers.
 *
 * A `Result` is either `{ ok: true, value }` or `{ ok: false, error }`. The
 * throwing APIs of the IO layer are thin wrappers around `*Result` variants,
 * so both calling styles share the same validation and error mapping.
 */

export interface OkResult<T> {
  readonly ok: true;
  readonly value: T;
}

export interface ErrResult<E> {
  readonly ok: false;
  readonly error: E;
}

export type Result<T, E = Error> = OkResult<T> | ErrResult<E>;

/** Build a successful {@link Result}. */
export function ok<T>(value: T): OkResult<T> {
  return Object.freeze({ ok: true as const, value });
}

/** Build a failed {@link Result}. */
export function err<E>(error: E): ErrResult<E> {
  return Object.freeze({ ok: false as const, error });
}

/** Type guard for successful results. */
export function isOk<T, E>(result: Result<T, E>): result is OkResult<T> {
  return result.ok;
}

/** Type guard for failed results. */
export function isErr<T, E>(result: Result<T, E>): result is ErrResult<E> {
  return !result.ok;
}

/** Transform the success value, leaving failures untouched. */
export function mapResult<T, E, U>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  return result.ok ? ok(fn(result.value)) : result;
}

/** Transform the error value, leaving successes untouched. */
export function mapError<T, E, F>(result: Result<T, E>, fn: (error: E) => F): Result<T, F> {
  return result.ok ? result : err(fn(result.error));
}

/** Return the success value or a fallback when the result failed. */
export function unwrapOr<T, E>(result: Result<T, E>, fallback: T): T {
  return result.ok ? result.value : fallback;
}

/** Return the success value or rethrow the stored error. */
export function unwrapResult<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value;
  throw result.error;
}

/** Return the stored error, or `undefined` when the result succeeded. */
export function getResultError<T, E>(result: Result<T, E>): E | undefined {
  return result.ok ? undefined : result.error;
}

/**
 * Run synchronous or asynchronous work and capture any thrown value as a
 * structured error using the supplied mapper. Never throws for mapped errors;
 * mapper failures are intentionally allowed to propagate.
 */
export async function tryResult<T, E>(
  work: () => Promise<T> | T,
  mapError: (error: unknown) => E,
): Promise<Result<T, E>> {
  try {
    return ok(await work());
  } catch (error) {
    return err(mapError(error));
  }
}
