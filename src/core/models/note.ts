/**
 * Note domain model: immutable shapes and default limits.
 * Behavioural helpers live in `core/note.ts`, query helpers in `core/note-query.ts`.
 */

export interface Note {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly tags: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface NoteLimits {
  readonly maxTitleLength: number;
  readonly maxBodyLength: number;
  readonly maxTagLength: number;
  readonly maxTags: number;
}

export const DEFAULT_NOTE_LIMITS: NoteLimits = Object.freeze({
  maxTitleLength: 120,
  maxBodyLength: 5000,
  maxTagLength: 32,
  maxTags: 10,
});

export interface CreateNoteInput {
  title: string;
  body?: string;
  tags?: readonly string[];
}

export interface CreateNoteOptions {
  id?: string;
  now?: Date;
  limits?: NoteLimits;
}

export interface NormalizedNoteInput {
  readonly title: string;
  readonly body: string;
  readonly tags: readonly string[];
}

export interface NoteSummary {
  readonly id: string;
  readonly title: string;
  readonly tags: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly preview: string;
}
