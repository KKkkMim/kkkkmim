# Architecture

## Goals

- Keep domain rules (notes, configuration, validation) independent from the CLI and from filesystem details.
- Make every boundary validate its input and fail with a typed error.
- Keep IO adapters behind timeout/retry guards, bounded reads, atomic writes and path containment checks, and expose structured `Result` variants alongside throwing APIs.
- Keep the CLI entry point thin: parse arguments, bootstrap dependencies, dispatch, map errors to exit codes.
- Stay dependency-free and runnable directly with Node.js 22+ (native TypeScript type stripping, ESM, `node:test`).

## Layers and dependency direction

```text
src/cli  ──▶ src/io ──▶ src/core ──▶ src/utils
   │                       ▲
   └───────────────────────┘
```

- `src/utils/` holds small, side-effect-free primitives (`validate.ts`, `ids.ts`, `dates.ts`, `paths.ts`, `text.ts`, `errors.ts`). Utils may reference `core/errors.ts` for typed exceptions; they do not depend on CLI or IO. `utils/errors.ts` only re-exports `getErrorCode` / `getErrorMessage` from `core/errors.ts` for backwards compatibility.
- `src/core/` holds the domain model and use cases:
  - `constants.ts`: shared constants — schema/format versions (`CONFIG_VERSION`, `STORE_FORMAT_VERSION`), default id settings (`DEFAULT_ID_PREFIX`, `DEFAULT_ID_LENGTH`), retry/search/preview limits and `CONFIG_BOUNDS`.
  - `models/`: pure type definitions and projections — `note.ts` (`Note`, `NoteLimits`, `NoteSummary`, `DEFAULT_NOTE_LIMITS`), `config.ts` (`AppConfig`, section configs, `NotesSettings`, `toNotesSettings`), `features.ts` (`TagStat`, `TagStatsOptions`, `NoteFilterCriteria`, `BatchRemoveResult`, `BatchTagResult`, `TAG_FILTER_MODES`, `SORT_ORDERS`, `BATCH_MODES`, `BATCH_ACTIONS`) and an `index.ts` barrel.
  - `errors.ts`: centralized error hierarchy — `ERROR_CODES`, `AppError` base class and concrete subclasses (`ValidationError`, `NotFoundError`, `StorageError`, `ConfigError`, `UsageError`). Instances keep frozen `details` plus an optional `cause`, expose `toJSON()`/`toString()`, and the module provides `isAppError`, `isAppErrorCode`, `getErrorMessage`, `getErrorCode`, `toAppError`, `serializeError`.
  - `validators.ts`: reusable boundary guards layered over `utils/validate.ts` and `utils/ids.ts` — `requireObject`, `requirePresent`, `requireBoundedString`, `requireNonEmptyString`, `requireText`, `requireChoice`, `requireIntegerInRange`, `requireLimit`, `requireFunction`, `requireArray`, `requireIdentifier`, `requirePrefix`, `findUnknownKeys`, `rejectUnknownKeys` (including prototype-polluting keys) and `hasDefinedKey`.
  - `config.ts`: `validateConfig`, `mergeConfig`, `freezeConfig` and `sanitizeConfig`. Pure functions; no file access. Missing keys, unknown keys (including dangerous prototype keys), unsafe integers, out-of-range values and cross-field limits (`defaultListLimit <= maxListLimit`) are rejected with `ConfigError` naming the failing path. `sanitizeConfig` validates and deep-freezes the result for use at IO boundaries. Uses path/id predicates from `src/utils/paths.ts` and `src/utils/ids.ts`.
  - `note.ts`: field normalization (`validateNoteLimits`, `normalizeTag`, `normalizeNoteInput`, `buildNote`, `createNote`), storage validation (`validateNote`), summaries (`createNoteSummary`) and query matching (`matchesQuery`). Input and stored-note records reject unknown keys; invalid limits and preview lengths fail fast. Uses `requireId` and `requireIsoTimestamp` from utils and re-exports model types.
  - `note-query.ts`: pure query helpers — `resolveNote`, `sortByRecency`, `filterNotesByTag`, `searchNotes`, `summarizeNotes`. Every helper validates the note list (and non-empty tag/search criteria) via `requireNoteList`.
  - `note-collection.ts`: pure immutable collection helpers — `collectNoteIds`, `appendNote`, `removeNoteById`. Exports `requireNoteRecord`/`requireNoteList` guards, rejects invalid ids and duplicate-id appends.
  - `features/`: pure, store-agnostic feature modules with explicit edge-case contracts:
    - `tags.ts`: `normalizeTagFilters` (single tag or list input, duplicate collapsing, canonical sort, max 50 filters), `filterNotesByTags` (`any`/`all` modes, empty set matches nothing, Unicode-aware) and `collectTagStats` (per-note deduped counts, blank tags ignored, sorted count descending then tag ascending).
    - `search.ts`: `normalizeFilterCriteria` (query optional, requires a query or at least one tag, rejects unknown keys and empty criteria), `filterNotes` (query + tag filters + ordering, never mutates input) and `sortNotes` (`recency`/`title`/`id` with deterministic tie-breaks via `utils/text.ts`).
    - `batch.ts`: `requireBatchTargets` / `requireBatchTags`, `removeNotesByIds`, `addTagsToNotes` and `removeTagsFromNotes`. Strict mode fails before any change on missing targets; best-effort skips `NOT_FOUND` targets and reports them; ambiguous prefixes always fail; duplicate targets/tags collapse; empty target/tag sets are no-ops; unchanged notes keep `updatedAt`; `updatedAt` never regresses when the clock moves backwards.
  - `store.ts`: `NoteStore` port (`readAll`, `writeAll`, `describe`).
  - `notes-service.ts`: `NotesService` use cases (`add`, `list`, `get`, `search`, `filter`, `listTags`, `batchRemove`, `batchAddTags`, `batchRemoveTags`). Coordinates the store with the modules above; constructor validates the store, injected `now`/`generateId` functions and config limits; `add`/`get`/`remove` validate input ids and note fields before touching storage; search/filter criteria are normalized before storage reads and batch methods skip writes when nothing changed. Exposes `settings` (projected via `toNotesSettings`) and re-exports `resolveNote` for compatibility.
- `src/io/` holds adapters around the outside world:
  - `errors.ts`: errno classification (`classifyIoError`, `isRetryableIoError`, `ioErrorHint`), the `IoTimeoutError` type, and builders (`createStorageError`, `createConfigError`, `toStorageError`, `errnoError`) that attach structured details (`operation`, `filePath`, `kind`, `code`, `retryable`, `hint`) and the original error as `cause`.
  - `runtime.ts`: timeout and retry guards (`withTimeout`, `withRetry`) plus `normalizeIoOptions`, which validates `{ timeoutMs, retries, retryDelayMs }`, rejects unknown option keys and fills defaults (5000 ms, 2 retries, 25 ms backoff).
  - `result.ts`: minimal `Result<T, E>` type and helpers (`ok`, `err`, `isOk`, `isErr`, `mapResult`, `mapError`, `unwrapOr`, `unwrapResult`, `getResultError`, `tryResult`).
  - `paths.ts`: lexical path safety checks — `isPathWithinBase`, `resolveWithinBase`, `requireFilePath`, `resolveFilePath` reject null bytes, trailing directory separators, `..` traversal and absolute paths outside a `rootDir`.
  - `read.ts`: `readUtf8FileBounded`, a size-bounded UTF-8 reader that returns a discriminated outcome (`ok`, `missing`, `too-large`, `directory`) and wraps OS calls in timeout/retry guards; unexpected OS errors propagate for caller-specific mapping.
  - `atomic.ts`: `atomicWriteFile` / `atomicWriteFileResult` write to `<file>.<pid>.<random>.tmp`, optionally `fsync`, rename over the target and clean up the temp file on every failure; both are protected by timeout and retry guards.
  - `config.ts`: reads `config/default.json` relative to the module URL and merges an optional user file. Reads are bounded (`maxBytes`, default 256 KiB) and guarded by timeout/retry; paths are validated; raw failures become `ConfigError` with structured details. Loaded configs pass through `sanitizeConfig`, so the IO boundary always returns an immutable, fully validated snapshot. `loadConfigResult` / `loadDefaultConfigResult` return `Result<AppConfig, ConfigError>`; the throwing `loadConfig` / `loadDefaultConfig` unwrap them.
  - `file-store.ts`: `FileNoteStore`, an atomic JSON-file implementation of `NoteStore` with format versioning and corruption checks. `decodeStoreDocument` and `encodeStoreDocument` convert between the file format and domain notes. Reads enforce `maxBytes` and distinguish missing files, directories, oversized files and invalid JSON; writes validate before touching the disk and use `atomicWriteFile`. Options `{ maxBytes, rootDir, timeoutMs, retries, retryDelayMs }` are validated in the constructor and `rootDir` constrains the file path. `readAllResult` / `writeAllResult` return structured results; `readAll` / `writeAll` throw the contained `StorageError`.
- `src/cli/` is the presentation and composition layer:
  - `args.ts`: pure argument parser returning a `ParsedInvocation`, throwing `UsageError` for malformed input, plus `hasPayloadOptions` shared by dispatch and handlers. Recognizes the feature flags `--sort`, `--min-count`, `--all-tags` and `--best-effort` alongside the note options.
  - `help.ts`, `render.ts`, `io.ts`, `version.ts`, `constants.ts`: presentation helpers and process exit codes.
  - `commands.ts`: validates command-specific option combinations and calls `NotesService`; wires `search` (query and/or tags, `--all-tags`, `--sort`), `tags` (`--min-count`, `--limit`) and `batch` (`remove`/`tag`/`untag`, `--tag`, `--best-effort`) to the feature methods and renders results.
  - `context.ts`: composition root for action commands — loads config, resolves the data directory, wires `FileNoteStore` + `NotesService` into a `CommandEnvironment`.
  - `main.ts`: parses arguments, short-circuits `help`/`version`, delegates to `createCommandEnvironment` + `executeCommand`, and converts errors to exit codes. Dependencies `io` and environment (`homeDir`, `cwd`) are injectable for tests.
  - `index.ts`: executable stub that sets `process.exitCode`.

## Request lifecycle

1. `parseArgs(argv)` converts raw tokens into a `ParsedInvocation` (command, positionals, options, flags). Unknown commands/options, missing option values and flags that receive inline values fail immediately with `USAGE_ERROR`.
2. `version` and `help` short-circuit before any configuration or storage access.
3. For action commands, `createCommandEnvironment` (`cli/context.ts`) calls `loadConfig(configPath?)`, which validates `config/default.json` and merges the optional user config. Unknown keys or invalid values raise `CONFIG_ERROR`.
4. The data directory is resolved: `--data-dir` (relative to `cwd`) or `<homeDir>/<config.storage.directory>`. Configured relative directories are resolved with `resolveWithinBase` so they cannot escape the home directory; `--data-dir` rejects blank and null-byte values.
5. `FileNoteStore` is constructed with `resolveWithinBase(dataDir, config.storage.fileName)`, the note limits and `{ rootDir: dataDir }`; `NotesService` is constructed with the store and config. It derives its `NotesSettings` via `toNotesSettings`.
6. `executeCommand` validates command-specific arguments/options (for example, rejecting `--title` on `list`) and invokes the service, which delegates validation to `note.ts`, collection updates to `note-collection.ts` and sorting/filtering/search to `note-query.ts`. Output is rendered as text or JSON.
7. Errors are reported by `main` as `<CODE>: <message>` on stderr with exit code `2` for usage errors and `1` for all other `AppError`s or unexpected failures.

## Validation and error boundaries

| Boundary | Validation | Failure |
| --- | --- | --- |
| CLI arguments | `parseArgs`, command handlers (`assertPositionalCount`, `rejectUnsupportedOptions`, `parseLimitOption`) | `UsageError` |
| User configuration | `validateConfig` / `mergeConfig` (missing values, types, ranges, cross-field limits, safe paths, unknown and prototype-polluting keys); `sanitizeConfig` deep-freezes the result | `ConfigError` |
| Note input | `normalizeNoteInput` (unknown keys, title/body lengths, tag normalization and limits, line ending normalization), `validateNoteLimits`, `createNote` options | `ValidationError` |
| Stored note record | `validateNote` (exact key set, id format, title/body lengths, tag limits, ISO timestamps, `updatedAt >= createdAt`) | `ValidationError` |
| Note lookup | `resolveNote` (exact id, unique prefix, empty/overlong input) | `NotFoundError` / `ValidationError` |
| Collections and queries | `requireNoteList` / `requireNoteRecord`, duplicate-id check in `appendNote`, non-empty search/tag criteria | `ValidationError` |
| Service boundary | `NotesService` constructor (store shape, config limits, callable `now`/`generateId`); `add`/`get`/`remove`/`list`/`search` validate before reading or writing storage | `ValidationError` / `StorageError` |
| IO options | `normalizeIoOptions` (object shape, unknown keys, integer bounds) in `FileNoteStore`, `loadConfig` and `atomicWriteFile` | `ValidationError` / `ConfigError` / `StorageError` |
| Path resolution | `resolveWithinBase` in `cli/context.ts`, `resolveFilePath` with `rootDir` in `FileNoteStore`, `requireFilePath` in `atomicWriteFile` (blank paths, null bytes, trailing separators, `..` escapes, absolute paths outside the base) | `ValidationError` / `UsageError` |
| File reads | `readUtf8FileBounded` (missing vs. directory vs. oversized vs. ok) plus timeout/retry guards | `ConfigError` / `StorageError` (`kind`, `code`, `retryable`, `hint`) |
| Storage read | `decodeStoreDocument` (JSON object, format version, per-note validation, duplicate ids); invalid JSON, directories and oversized files are mapped with structured details | `StorageError` |
| Storage write | `encodeStoreDocument` re-validates notes; `atomicWriteFile` writes to a temp file, `fsync`s and renames atomically with retry/cleanup | `StorageError` |
| Structured results | `loadConfigResult`, `loadDefaultConfigResult`, `FileNoteStore.readAllResult` / `writeAllResult`, `atomicWriteFileResult` return `Result<T, E>` instead of throwing | `{ ok: false, error }` with the same typed errors |

All validation helpers throw `AppError` subclasses carrying a stable `code`, frozen structured `details` and an optional `cause`; `serializeError` / `toAppError` in `core/errors.ts` convert untrusted thrown values at adapter boundaries.

Notes are immutable (`Object.freeze`) and timestamps are ISO-8601 UTC strings. Stored data is never coerced silently: invalid records cause the read to fail instead of being dropped. Validated configurations are additionally deep-frozen by `sanitizeConfig`, so runtime settings are immutable snapshots.

## Persistence format

`notes.json` contains `{ "version": 1, "notes": [ ... ] }`. Missing files read as an empty list. Reads are bounded by `maxBytes` (default 32 MiB for the store, 256 KiB for configuration files) and wrapped in per-attempt timeouts with bounded retries for transient errors (`EBUSY`, `EAGAIN`, `ETXTBSY`, `EMFILE`, `ENFILE`, `EPERM`, `EACCES`).

Writes go to `<file>.<pid>.<random>.tmp` in the target directory, are synced with `fsync` (configurable via `sync: false`), and are renamed over the destination, so readers never observe a partially written file. Any failure removes the temp file, preserves the previous content and throws a `StorageError` whose `details` include `operation`, `filePath`, `kind`, `code` (when available), `retryable` and `hint`. A `FileNoteStore` can be constrained to a base directory via `rootDir`; the CLI always sets it to the resolved data directory.

## Configuration

`config/default.json` is the single source of defaults. It is validated by the same `validateConfig` used for merged configs, so the bundled defaults cannot drift from the schema. User overrides are partial JSON objects; only known sections/keys are merged and the merged document is validated as a whole (for example `defaultListLimit <= maxListLimit`).

## Testing strategy

Tests use the built-in `node:test` runner with `node:assert/strict`. `npm test` delegates to `scripts/test.mjs`, which runs every suite directory and enforces the coverage gates in `config/coverage.json` over `src/**/*.ts` (excluding the `src/cli/index.ts` executable stub).

Root suites (`tests/*.test.ts`):

- `tests/utils.test.ts`: validation guards, id generation, date handling.
- `tests/validators.test.ts`: boundary validators (`requirePresent`, `requireBoundedString`, `requireChoice`, `requireIntegerInRange`, `requireLimit`, `requireFunction`, `requireArray`, `requireIdentifier`, `requirePrefix`, `findUnknownKeys`/`rejectUnknownKeys`, `hasDefinedKey`).
- `tests/errors.test.ts`: error code constants, subclass hierarchy, frozen details, `cause`, `toJSON`, `isAppError`, `toAppError`, `serializeError`.
- `tests/boundaries.test.ts`: missing/dangerous config keys, frozen `sanitizeConfig` snapshots, note/record/collection/query/service boundary guards and fail-fast behavior.
- `tests/guards.test.ts`: `requireId`, `isValidIdPrefix`, `requireIsoTimestamp`, plain-file-name and safe-relative-path predicates.
- `tests/io.test.ts`: errno classification and hints, error builders, `Result` helpers, timeout/retry guards, option normalization, path containment, bounded reads, atomic writes (success, overwrite, binary, cleanup on failure, invalid input), config loading limits/results and `FileNoteStore` option/path/size/structured-result behaviour.
- `tests/config.test.ts`: default config validity, config rejection cases, merging, loading files and IO errors.
- `tests/note.test.ts`: note normalization, validation, summaries, search matching.
- `tests/note-query.test.ts`: `resolveNote`, recency sorting, tag filtering, search filtering, summary mapping and immutable collection helpers.
- `tests/models.test.ts`: model defaults and constants agree with `config/default.json`, `toNotesSettings`, service settings, store document encode/decode and format-version round-trip.
- `tests/file-store.test.ts`: round-trips, overwrite semantics, corruption and invalid-note handling in temporary directories.
- `tests/notes-service.test.ts`: use cases over an in-memory `NoteStore`, sorting/limits, id resolution, collision retries.
- `tests/features.test.ts`: tag statistics/filtering, Unicode input, empty sets, duplicates, deterministic ordering, batch behavior and service integration.
- `tests/args.test.ts`: pure parser behaviour.
- `tests/cli.test.ts`: end-to-end `main()` invocations with captured IO and temporary data/home directories.

Focused suites:

- `tests/unit/`: validators/primitives (`validators.test.ts`, `utils.test.ts`), errors and `Result` (`errors.test.ts`, `io-errors.test.ts`, `result.test.ts`), notes and queries (`note.test.ts`, `note-query.test.ts`), features (`features-tags.test.ts`, `features-search.test.ts`, `features-batch.test.ts`), `NotesService` (`notes-service.test.ts`) and the test runner (`test-runner.test.ts`).
- `tests/integration/`: `config-boundaries.test.ts` and `io-boundaries.test.ts` exercise real files and temporary directories.
- `tests/cli/`: `contract.test.ts` asserts the in-process CLI contract; `invocation.test.ts` spawns `src/cli/index.ts` as a child process.

Shared test support lives in `tests/fixtures.ts`, `tests/fixtures/sample-notes.ts` and `tests/helpers/index.ts`. See [`docs/testing.md`](testing.md) for runner flags, coverage gates, fixtures and recipes for writing new tests.

## Extension guide

See [`docs/extending.md`](extending.md) for step-by-step recipes covering commands, features, configuration fields, validation rules, error codes, storage backends and IO options. In short:

- New use case: add a method to `NotesService` operating through `NoteStore`; compose pure helpers from `note.ts`, `note-collection.ts`, `note-query.ts` and `features/` rather than adding logic to the service or CLI. Keep validation in `core`.
- New command: extend `CommandName` and `parseArgs` in `args.ts`, add help text in `help.ts`, add allowed options and a handler case in `commands.ts`, then document it in `README.md` and `CHANGELOG.md`.
- New storage backend: implement `NoteStore` under `src/io/` and wire it in `cli/context.ts`.
- New configuration field: add it to `config/default.json`, extend the model in `core/models/config.ts`, `SECTION_KEYS` and `validateConfig` (and `mergeConfig` automatically picks it up), then document the field.
- New shared constant or bound: add it to `core/constants.ts` (or the relevant util module for primitive ids/dates/paths) and reference it from the model/config code rather than hard-coding literals.

## Related documentation

- [`README.md`](../README.md) — user-facing setup, commands, configuration, errors and testing.
- [`docs/testing.md`](testing.md) — test layout, runner flags, coverage gates, fixtures and test recipes.
- [`docs/extending.md`](extending.md) — extension recipes and checklists.
- [`CHANGELOG.md`](../CHANGELOG.md) — versioned change history.
