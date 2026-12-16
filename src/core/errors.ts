export type AppErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'STORAGE_ERROR'
  | 'CONFIG_ERROR'
  | 'USAGE_ERROR';

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: AppErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('VALIDATION_ERROR', message, details);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('NOT_FOUND', message, details);
    this.name = 'NotFoundError';
  }
}

export class StorageError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('STORAGE_ERROR', message, details);
    this.name = 'StorageError';
  }
}

export class ConfigError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('CONFIG_ERROR', message, details);
    this.name = 'ConfigError';
  }
}

export class UsageError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('USAGE_ERROR', message, details);
    this.name = 'UsageError';
  }
}
