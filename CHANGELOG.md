# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Shared core constants module `src/core/constants.ts` (`CONFIG_VERSION`, `STORE_FORMAT_VERSION`, default id prefix/length, id retry limit, search/preview limits and `CONFIG_BOUNDS`).
- Pure model modules under `src/core/models/` (`note.ts`, `config.ts`, barrel `index.ts`) with `NotesSettings` and `toNotesSettings` projection.
- Decoupled query and collection modules `src/core/note-query.ts` (`resolveNote`, `sortByRecency`, `filterNotesByTag`, `searchNotes`, `summarizeNotes`) and `src/core/note-collection.ts` (`collectNoteIds`, `appendNote`, `removeNoteById`).
- Shared helpers `requireId` / `isValidIdPrefix` (`src/utils/ids.ts`), `requireIsoTimestamp` (`src/utils/dates.ts`) and path predicates `isPlainFileName` / `isSafeRelativePath` (`src/utils/paths.ts`).
- CLI composition module `src/cli/context.ts` (`resolveDataDir`, `createCommandEnvironment`), `src/cli/constants.ts` exit codes and `hasPayloadOptions` in `src/cli/args.ts`.
- `encodeStoreDocument` in `src/io/file-store.ts` so writing and reading share the same versioned document format and note validation.
- Tests for the new modules: `tests/note-query.test.ts`, `tests/models.test.ts` and `tests/guards.test.ts`.
- Modular source layout: `src/core/` (domain, config, errors, service), `src/io/` (config loader, JSON file store), `src/cli/` (thin entry point, argument parser, handlers, rendering, help), `src/utils/` (validation, ids, dates, error helpers).
- Default configuration file `config/default.json` with validated storage, notes and output settings.
- Thin CLI entry point `src/cli/index.ts` (plus `src/cli/main.ts`) supporting `add`, `list`, `show`, `search`, `remove`, `config`, `help` and `version`, with `--json`, `--data-dir`, `--config`, `--help` and `--version` global options.
- Typed error hierarchy (`AppError`, `ValidationError`, `NotFoundError`, `StorageError`, `ConfigError`, `UsageError`) with stable codes and exit codes (`0` success, `2` usage, `1` other failures).
- Atomic JSON persistence (`FileNoteStore`) with format versioning, record validation, duplicate-id detection and corrupt-file protection.
- Configuration merging and validation (`validateConfig`, `mergeConfig`, `loadConfig`) that rejects unknown keys and unsafe storage paths.
- Unit and integration tests (`node:test`) covering utils, config, note model, file store, notes service, argument parsing and end-to-end CLI flows.
- Documentation: `README.md` (usage, layout, configuration, data format, exit codes) and `docs/architecture.md`.

### Changed

- Refactored core logic into cohesive modules: `NotesService` now orchestrates the store using pure helpers from `note-query.ts` and `note-collection.ts`, and consumes projected `NotesSettings` instead of reaching into the full config.
- Removed duplicated helpers: note id validation, ISO timestamp checks, id-prefix validation, path predicates and document encoding now live in one shared place; `core/note.ts`, `core/config.ts` and `core/notes-service.ts` re-export moved types and `resolveNote` for backwards-compatible imports.
- Moved shared constants and model definitions out of `core/config.ts`, `core/note.ts`, `core/notes-service.ts` and `io/file-store.ts` into `core/constants.ts` and `core/models/`.
- Split CLI bootstrap out of `src/cli/main.ts` into `src/cli/context.ts`; `hasPayloadOptions` moved to `src/cli/args.ts`.
- Updated `README.md` and `docs/architecture.md` for the new module layout and extension guide.
- Replaced the placeholder README with full project documentation.
- Replaced the ad-hoc activity notes in this changelog with a structured Keep a Changelog layout.
