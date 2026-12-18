import { isAbsolute, relative, resolve, sep } from 'node:path';
import { ValidationError } from '../core/errors.ts';
import { describeType } from '../utils/validate.ts';

/**
 * Path safety checks for the IO boundary: validate file path arguments and
 * keep resolved paths inside an allowed base directory (no `..` traversal, no
 * absolute escapes, no null bytes).
 *
 * These checks are purely lexical (no filesystem access), so they cannot
 * detect symlinks that point outside the base directory. Callers that need to
 * defeat symlink attacks must additionally inspect real paths.
 */

/** Whether `targetPath` resolves to `baseDir` itself or a descendant of it. */
export function isPathWithinBase(baseDir: string, targetPath: string): boolean {
  if (typeof baseDir !== 'string' || typeof targetPath !== 'string') return false;
  if (baseDir.trim() === '' || targetPath.trim() === '') return false;
  if (baseDir.includes('\0') || targetPath.includes('\0')) return false;
  const base = resolve(baseDir);
  const target = resolve(targetPath);
  const rel = relative(base, target);
  if (rel === '') return true;
  if (isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../');
}

function requireBaseDir(baseDir: unknown, label: string): string {
  if (typeof baseDir !== 'string' || baseDir.trim() === '') {
    throw new ValidationError(`${label} must be a non-empty string`, { received: describeType(baseDir) });
  }
  if (baseDir.includes('\0')) {
    throw new ValidationError(`${label} must not contain null bytes`, { received: baseDir });
  }
  return resolve(baseDir);
}

function validateFilePathString(filePath: unknown, label: string): string {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    throw new ValidationError(`${label} must be a non-empty string`);
  }
  if (filePath.includes('\0')) {
    throw new ValidationError(`${label} must not contain null bytes`, { received: filePath });
  }
  if (/[\\/]$/.test(filePath)) {
    throw new ValidationError(`${label} must point to a file, not a directory`, { received: filePath });
  }
  return filePath;
}

/** Validate a file path argument and return its absolute, normalized form. */
export function requireFilePath(filePath: unknown, label = 'filePath'): string {
  return resolve(validateFilePathString(filePath, label));
}

/**
 * Resolve a file path, optionally constraining it to `rootDir`. Relative
 * paths are resolved against `rootDir` when one is given; absolute paths
 * outside `rootDir` and `..` traversals are rejected with a
 * {@link ValidationError}.
 */
export function resolveFilePath(filePath: unknown, rootDir?: string, label = 'filePath'): string {
  const raw = validateFilePathString(filePath, label);
  if (rootDir === undefined) return resolve(raw);
  const base = requireBaseDir(rootDir, 'rootDir');
  const target = resolve(base, raw);
  if (!isPathWithinBase(base, target)) {
    throw new ValidationError(`${label} escapes the allowed base directory`, {
      filePath: target,
      baseDir: base,
      reason: 'path-traversal',
    });
  }
  return target;
}

/**
 * Resolve path `segments` below `baseDir`, guaranteeing the result stays
 * inside `baseDir`. Used for user-configurable relative locations such as the
 * notes directory and file name.
 */
export function resolveWithinBase(baseDir: string, ...segments: readonly string[]): string {
  const base = requireBaseDir(baseDir, 'baseDir');
  for (const segment of segments) {
    if (typeof segment !== 'string') {
      throw new ValidationError('Path segment must be a string', { received: describeType(segment) });
    }
    if (segment.includes('\0')) {
      throw new ValidationError('Path segment must not contain null bytes', { received: segment });
    }
  }
  const target = resolve(base, ...segments);
  if (!isPathWithinBase(base, target)) {
    throw new ValidationError(`Resolved path escapes base directory: ${target}`, {
      baseDir: base,
      target,
      reason: 'path-traversal',
    });
  }
  return target;
}
