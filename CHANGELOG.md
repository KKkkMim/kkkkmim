# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

_Nothing yet._

## [0.1.0] - 2026-12-20

### Added

- 2026-12-20: Documentation set: rewritten `README.md` (architecture overview, setup, usage examples, configuration, error behavior, testing and extension pointers), new focused guides `docs/testing.md` (suite layout, runner flags, coverage gates, fixtures, test recipes) and `docs/extending.md` (step-by-step extension recipes and checklists), and a refreshed `docs/architecture.md` with links to both guides.
- 2026-12-20: Coverage gate configuration `config/coverage.json` (include `src/**/*.ts`, exclude `src/cli/index.ts`, thresholds lines 95%, functions 95%, branches 90%).
- 2026-12-20: Dependency-free test runner `scripts/test.mjs` with `--root`/`--unit`/`--integration`/`--cli`/`--all` selection, `--coverage`/`--no-coverage` toggles, validated coverage config loading and exit-code propagation from `node --test --experimental-test-coverage`; npm scripts `test`, `test:unit`, `test:integration`, `test:cli` and `test:coverage` wire it in.
- 2026-12-20: Integration suites under `tests/integration/`: `config-boundaries.test.ts` (real override files, default merge, frozen snapshots, missing/malformed/oversized/invalid-schema configs, invalid paths and I/O options) and `io-boundaries.test.ts` (`FileNoteStore` + `NotesService` over temp directories, persistence round-trips, nested directory creation, corrupt/duplicate/oversized documents, path containment, failed writes preserving content and no-op failure paths).
- 2026-12-20: CLI contract suites under `tests/cli/`: `contract.test.ts` (stdout/stderr separation, exit-code mapping, `USAGE_ERROR` hint formatting, unexpected error containment, JSON output shapes, flags/aliases/inline values/`--`, help/version short-circuiting) and `invocation.test.ts` (child-process invocation of `src/cli/index.ts`, full lifecycle, failure exit codes and relative `--data-dir`/`--config` resolution).
- 2026-12-20: Runner unit suite `tests/unit/test-runner.test.ts` covering flag parsing, coverage config validation, suite discovery and `node --test` argument construction.
- 2026-12-19: Comprehensive unit test suite under `tests/unit/` covering validators and primitive guards (`validators.test.ts`, `utils.test.ts`), the error hierarchy and errno mapping (`errors.test.ts`, `io-errors.test.ts`), `Result` helpers (`result.test.ts`), note construction/validation and query helpers (`note.test.ts`, `note-query.test.ts`), tag/search/batch feature edge cases (`features-tags.test.ts`, `features-search.test.ts`, `features-batch.test.ts`) and `NotesService` orchestration (`notes-service.test.ts`).
- 2026-12-19: Shared test support: `tests/fixtures.ts` builders (`makeConfig` with partial patches, `makeNote`, `MemoryStore` read/write counters, `createTestService`, `captureIo`), shared sample data in `tests/fixtures/sample-notes.ts` and `tests/helpers/index.ts` coded-error assertions, fixed clocks and sequence id generators.
- 2026-12-19: Feature modules under `src/core/features/`: `tags.ts` (`normalizeTagFilters`, `filterNotesByTags`, `collectTagStats`), `search.ts` (`normalizeFilterCriteria`, `filterNotes`, `sortNotes`) and `batch.ts` (`requireBatchTargets`, `requireBatchTags`, `removeNotesByIds`, `addTagsToNotes`, `removeTagsFromNotes`), plus the barrel `index.ts` and model types in `src/core/models/features.ts` (`TagStat`, `NoteFilterCriteria`, `BatchRemoveResult`, `BatchTagResult`, `TAG_FILTER_MODES`, `SORT_ORDERS`, `BATCH_MODES`, `BATCH_ACTIONS`).
- 2026-12-19: New CLI commands `tags` (tag statistics with `--min-count` and `--limit`) and `batch <remove|tag|untag>` (atomic `strict` default, `--best-effort`, JSON output), plus new `search` options `--tag` (repeatable), `--all-tags` and `--sort recency|title|id`; a query is now optional when at least one `--tag` filter is supplied.
- 2026-12-19: New `NotesService` methods `filter`, `listTags`, `batchRemove`, `batchAddTags` and `batchRemoveTags`, and `search` options `tags`/`tagMode`/`sort` while the existing `tag` option keeps working.
- 2026-12-19: Shared text helpers in `src/utils/text.ts` (`canonicalText`, `normalizeForSearch`, `normalizeTagText`, `compareStrings`) providing Unicode NFC + lowercase normalization and locale-independent deterministic ordering.
- 2026-12-19: New test suite `tests/features.test.ts` covering tag statistics/filtering, Unicode input, empty sets, duplicates, deterministic ordering, batch behavior and service integration; `tests/cli.test.ts` and `tests/args.test.ts` were extended for the new commands and flags.
- 2026-12-18: Hardened I/O modules under `src/io/`: `errors.ts` (errno classification, `IoTimeoutError`, retryability hints, structured `StorageError` / `ConfigError` mapping with `operation`, `filePath`, `kind`, `code`, `retryable`, `hint` and `cause`), `runtime.ts` (`withTimeout`, `withRetry`, `normalizeIoOptions`), `paths.ts` (`isPathWithinBase`, `resolveWithinBase`, `requireFilePath`, `resolveFilePath`), `read.ts` (`readUtf8FileBounded`), `atomic.ts` (`atomicWriteFile`, `atomicWriteFileResult`, `createTempPath`) and `result.ts` (`Result<T, E>`, `ok`, `err`, `isOk`, `isErr`, `mapResult`, `mapError`, `unwrapOr`, `unwrapResult`, `getResultError`, `tryResult`).
- 2026-12-18: Structured result APIs `loadConfigResult`, `loadDefaultConfigResult`, `FileNoteStore.readAllResult` / `writeAllResult` and `atomicWriteFileResult`; the throwing variants unwrap the same results.
- 2026-12-18: Configurable I/O guards and limits: `ConfigLoadOptions` / `loadConfig(path, options)` and `FileNoteStore` options (`timeoutMs`, `retries`, `retryDelayMs`, `maxBytes`, `rootDir`) with unknown-key rejection and bounds validation.
- 2026-12-18: New test suite `tests/io.test.ts` covering error classification, result helpers, timeout/retry guards, path traversal checks, bounded reads, atomic write success/failure/cleanup, config size/option limits and store structured results.
- 2026-12-17: Centralized error helpers in `src/core/errors.ts`: `ERROR_CODES` / `ALL_ERROR_CODES`, `UNKNOWN_ERROR_CODE`, `isAppError`, `isAppErrorCode`, `getErrorMessage`, `getErrorCode`, `toAppError`, `serializeError`; `AppError` now freezes copied `details`, supports an optional `cause`, and exposes `toJSON()` / a code-aware `toString()`. `src/utils/errors.ts` re-exports the helpers for backwards compatibility.
- 2026-12-17: Reusable boundary validators in `src/core/validators.ts`: `requireObject`, `requirePresent` (missing `null`/`undefined` values), `requireBoundedString`, `requireNonEmptyString`, `requireText`, `requireChoice`, `requireIntegerInRange`, `requireLimit`, `requireFunction`, `requireArray`, `requireIdentifier`, `requirePrefix`, `findUnknownKeys`, `rejectUnknownKeys` (unknown and prototype-polluting keys), `hasDefinedKey`.
- 2026-12-17: Config sanitization helpers `freezeConfig` and `sanitizeConfig` in `src/core/config.ts`; `loadConfig` / `loadDefaultConfig` now return deep-frozen, fully validated snapshots. Missing config values report `is required (missing value)`, unsafe integers are rejected, and prototype-polluting keys are reported as unknown keys.
- 2026-12-17: Boundary guards across core modules: `validateNoteLimits` and unknown-key rejection for note input/stored records, validated preview lengths, `requireNoteRecord` / `requireNoteList` guards plus duplicate-id checks in collection helpers, query criteria validation, and `NotesService` construction/operation guards (callable `now`/`generateId`, config limit checks, fail-fast id/input validation before storage access).
- 2026-12-17: New test suites `tests/errors.test.ts`, `tests/validators.test.ts` and `tests/boundaries.test.ts` (error hierarchy, validator helpers, config sanitization and fail-fast core guards).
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

- 2026-12-20: `CHANGELOG.md` reorganized into versioned sections (`[Unreleased]` and `[0.1.0]`) with `Added` / `Changed` grouping and reverse-chronological entries.
- 2026-12-20: `npm test` now delegates to `node scripts/test.mjs`, running root, unit, integration and CLI suites together with the coverage gates from `config/coverage.json`; README documents the runner flags, suite layout and coverage thresholds.
- 2026-12-19: `npm test` now runs both `tests/*.test.ts` and `tests/unit/*.test.ts`; README documents the `tests/unit/`, `tests/fixtures/` and `tests/helpers/` layout.
- 2026-12-19: Unicode-aware normalization: `normalizeTag` now trims, NFC-composes and lowercases tags so canonically equivalent spellings (`É` and `e\u0301`) deduplicate; `matchesQuery` normalizes both the query and the note text to NFC + lowercase. ASCII behavior is unchanged.
- 2026-12-19: `sortByRecency` now delegates to `sortNotes(notes, 'recency')`, replacing `localeCompare` tie-breaking with deterministic UTF-16 code unit ordering; ordering is identical for ASCII ids and reproducible across locales.
- 2026-12-19: Updated `README.md` and `docs/architecture.md` with the tagging, search/filtering and batch feature modules, CLI usage and explicit edge-case behavior.
- 2026-12-18: `FileNoteStore` now writes via `atomicWriteFile` (`fsync` + rename + temp cleanup), reads through `readUtf8FileBounded` with `maxBytes` limits, maps OS/JSON errors with structured details, validates constructor options and constrains file paths to `rootDir`; missing files still read as `[]` and existing error messages are preserved.
- 2026-12-18: `src/io/config.ts` now uses bounded, timeout/retry-guarded reads, validates override paths (blank, null bytes, trailing separator) and reports missing/directory/oversized/invalid-JSON failures as `ConfigError` with `kind`/`code`/`retryable`/`hint` details.
- 2026-12-18: CLI composition (`src/cli/context.ts`) re-checks configured storage paths with `resolveWithinBase`, rejects null bytes in `--data-dir`, computes the store path inside the resolved data directory and passes `rootDir` to `FileNoteStore`.
- 2026-12-18: Updated `README.md` and `docs/architecture.md` with the hardened I/O layer, structured results, path safety, size limits and I/O guard options.
- 2026-12-17: `requireInteger` / `requireStringArray` in `src/utils/validate.ts` now reject unsafe integers, validate rule bounds and support item-count limits; `toInteger` delegates to the same safe-integer check.
- 2026-12-17: Core modules (`note.ts`, `note-collection.ts`, `note-query.ts`, `notes-service.ts`, `config.ts`) now route validation through `src/core/validators.ts` so invalid inputs fail fast with actionable `ValidationError` / `ConfigError` messages; `NotesService.add` no longer writes when input validation fails.
- 2026-12-17: Updated `README.md` and `docs/architecture.md` with the error hierarchy, validator module, config sanitization and expanded validation boundary table.
- Refactored core logic into cohesive modules: `NotesService` now orchestrates the store using pure helpers from `note-query.ts` and `note-collection.ts`, and consumes projected `NotesSettings` instead of reaching into the full config.
- Removed duplicated helpers: note id validation, ISO timestamp checks, id-prefix validation, path predicates and document encoding now live in one shared place; `core/note.ts`, `core/config.ts` and `core/notes-service.ts` re-export moved types and `resolveNote` for backwards-compatible imports.
- Moved shared constants and model definitions out of `core/config.ts`, `core/note.ts`, `core/notes-service.ts` and `io/file-store.ts` into `core/constants.ts` and `core/models/`.
- Split CLI bootstrap out of `src/cli/main.ts` into `src/cli/context.ts`; `hasPayloadOptions` moved to `src/cli/args.ts`.
- Updated `README.md` and `docs/architecture.md` for the new module layout and extension guide.
- Replaced the placeholder README with full project documentation.
- Replaced the ad-hoc activity notes in this changelog with a structured Keep a Changelog layout.
