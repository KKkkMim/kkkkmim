import type { AppConfig, NotesConfig, OutputConfig, StorageConfig } from '../src/core/models/config.ts';
import type { Note } from '../src/core/models/note.ts';
import { NotesService } from '../src/core/notes-service.ts';
import type { NoteStore } from '../src/core/store.ts';
import type { CliIo } from '../src/cli/io.ts';

/** Fixed clock shared by fixtures that need deterministic timestamps. */
export const FIXED_NOW = new Date('2026-12-19T12:00:00.000Z');

export interface ConfigPatch {
  storage?: Partial<StorageConfig>;
  notes?: Partial<NotesConfig>;
  output?: Partial<OutputConfig>;
}

export function makeConfig(patch: ConfigPatch = {}): AppConfig {
  const base: AppConfig = {
    version: 1,
    storage: { fileName: 'notes.json', directory: '.kkkkmim' },
    notes: {
      maxTitleLength: 120,
      maxBodyLength: 5000,
      maxTagLength: 32,
      maxTags: 10,
      defaultListLimit: 20,
      maxListLimit: 200,
      idPrefix: 'n',
      idLength: 8,
    },
    output: { dateFormat: 'iso', prettyJson: true },
  };
  return {
    ...base,
    storage: { ...base.storage, ...patch.storage },
    notes: { ...base.notes, ...patch.notes },
    output: { ...base.output, ...patch.output },
  };
}

/** Build a frozen note with sensible defaults for tests. */
export function makeNote(overrides: Partial<Note> = {}): Note {
  const tags = overrides.tags ?? ['dev'];
  return Object.freeze({
    id: 'n-00000001',
    title: 'Sample note',
    body: 'Sample body',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
    tags: Object.freeze([...tags]),
  });
}

export class MemoryStore implements NoteStore {
  notes: Note[];
  reads = 0;
  writes = 0;

  constructor(initial: readonly Note[] = []) {
    this.notes = [...initial];
  }

  async readAll(): Promise<Note[]> {
    this.reads += 1;
    return [...this.notes];
  }

  async writeAll(notes: readonly Note[]): Promise<void> {
    this.notes = [...notes];
    this.writes += 1;
  }

  describe(): string {
    return 'memory://notes';
  }
}

export interface TestServiceOptions {
  notes?: readonly Note[];
  config?: AppConfig;
  store?: NoteStore;
  now?: () => Date;
  generateId?: (options: { prefix: string; length: number }) => string;
}

export interface TestServiceContext {
  service: NotesService;
  store: NoteStore;
  config: AppConfig;
}

/**
 * Build a `NotesService` backed by an in-memory store with a fixed clock and a
 * deterministic id generator (sequence ids when none is supplied).
 */
export function createTestService(options: TestServiceOptions = {}): TestServiceContext {
  const config = options.config ?? makeConfig();
  const store = options.store ?? new MemoryStore(options.notes ?? []);
  let generated = 0;
  const generateId =
    options.generateId ??
    ((idOptions: { prefix: string; length: number }): string => {
      generated += 1;
      const suffix = generated
        .toString(36)
        .padStart(idOptions.length, '0')
        .slice(-idOptions.length);
      return `${idOptions.prefix}-${suffix}`;
    });
  const service = new NotesService({
    store,
    config,
    now: options.now ?? (() => new Date(FIXED_NOW)),
    generateId,
  });
  return { service, store, config };
}

export interface CapturedOutput {
  io: CliIo;
  stdout: string[];
  stderr: string[];
  text(): string;
  errorText(): string;
}

export function captureIo(): CapturedOutput {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      stdout: (line: string) => stdout.push(line),
      stderr: (line: string) => stderr.push(line),
    },
    stdout,
    stderr,
    text: () => stdout.join('\n'),
    errorText: () => stderr.join('\n'),
  };
}
