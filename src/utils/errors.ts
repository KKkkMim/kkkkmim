/**
 * Back-compat re-exports of the error helpers. The canonical implementations
 * now live in `src/core/errors.ts` alongside the error class hierarchy.
 */
export { getErrorCode, getErrorMessage } from '../core/errors.ts';
