import type { Note } from './note.ts';

/**
 * Persistence port used by the core layer. Adapters live in `src/io`.
 */
export interface NoteStore {
  readAll(): Promise<Note[]>;
  writeAll(notes: readonly Note[]): Promise<void>;
  describe(): string;
}
