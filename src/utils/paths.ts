/**
 * Side-effect-free path predicates shared by configuration validation.
 * They only inspect strings; no filesystem access happens here.
 */

/** A plain file name must not contain separators or refer to a directory entry. */
export function isPlainFileName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value !== '.' &&
    value !== '..' &&
    !/[\\/]/.test(value) &&
    !value.includes('\0')
  );
}

/** A safe relative path must stay below its base directory on every platform. */
export function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.trim() === '' || value.includes('\0')) return false;
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/.test(value)) return false;
  const segments = value.split(/[\\/]+/).filter((segment) => segment.length > 0);
  if (segments.length === 0) return false;
  return segments.every((segment) => segment !== '.' && segment !== '..');
}
