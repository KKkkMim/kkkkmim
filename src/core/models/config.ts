import type { DateDisplayFormat } from '../../utils/dates.ts';
import type { NoteLimits } from './note.ts';

export interface StorageConfig {
  fileName: string;
  directory: string;
}

export interface NotesConfig {
  maxTitleLength: number;
  maxBodyLength: number;
  maxTagLength: number;
  maxTags: number;
  defaultListLimit: number;
  maxListLimit: number;
  idPrefix: string;
  idLength: number;
}

export interface OutputConfig {
  dateFormat: DateDisplayFormat;
  prettyJson: boolean;
}

export interface AppConfig {
  version: number;
  storage: StorageConfig;
  notes: NotesConfig;
  output: OutputConfig;
}

/**
 * Narrow, behaviour-oriented view of the configuration consumed by the
 * notes service. Decouples use cases from storage/output settings.
 */
export interface NotesSettings {
  readonly limits: NoteLimits;
  readonly idPrefix: string;
  readonly idLength: number;
  readonly defaultListLimit: number;
  readonly maxListLimit: number;
}

/** Project a resolved application configuration onto notes-service settings. */
export function toNotesSettings(config: AppConfig): NotesSettings {
  const { notes } = config;
  return {
    limits: {
      maxTitleLength: notes.maxTitleLength,
      maxBodyLength: notes.maxBodyLength,
      maxTagLength: notes.maxTagLength,
      maxTags: notes.maxTags,
    },
    idPrefix: notes.idPrefix,
    idLength: notes.idLength,
    defaultListLimit: notes.defaultListLimit,
    maxListLimit: notes.maxListLimit,
  };
}
