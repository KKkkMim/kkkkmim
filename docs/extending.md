# Extending the sandbox

This guide describes how to add new behavior to `kkkkmim` without breaking the layering (`cli → io → core → utils`). Every recipe ends with the same quality bar: pure logic tested in `tests/unit/`, boundary behavior tested in `tests/integration/`, CLI behavior tested in `tests/cli/`, and documentation updated in `README.md` and `CHANGELOG.md`.

## Where does my change belong?

| Kind of change | Layer | Typical files |
| --- | --- | --- |
| Pure domain rule (normalization, filtering, sorting, batch semantics) | `src/core/features/` or `src/core/note*.ts` | `features/tags.ts`, `features/search.ts`, `features/batch.ts`, `note.ts`, `note-query.ts`, `note-collection.ts` |
| New type or constant | `src/core/models/` or `src/core/constants.ts` | `models/note.ts`, `models/config.ts`, `models/features.ts` |
| Validation guard reused by several modules | `src/core/validators.ts` | new `require*` / `reject*` helper |
| New use case exposed to the CLI | `src/core/notes-service.ts` | new service method |
| New error code or error mapping | `src/core/errors.ts` | `ERROR_CODES`, subclass |
| New configuration field | `config/default.json`, `src/core/models/config.ts`, `src/core/config.ts` | schema + validation |
| Filesystem access, retries, size limits, path safety | `src/io/` | `read.ts`, `atomic.ts`, `paths.ts`, `runtime.ts`, `errors.ts`, `result.ts` |
| CLI flag, help text, rendering, exit codes | `src/cli/` | `args.ts`, `help.ts`, `commands.ts`, `render.ts`, `main.ts` |

Rules of thumb:

- `src/core/` must never import from `src/cli/` or `src/io/`. It receives a `NoteStore` port (`src/core/store.ts`) and injected `now` / `generateId` functions.
- `src/utils/` stays side-effect-free and must not import from `cli`, `io` or higher-level `core` modules (only `core/errors.ts` for typed exceptions).
- Validate at boundaries, not just in the CLI: service methods must fail fast before reading or writing storage.
- Keep CLI handlers thin — parse and validate command-specific options, call the service, render the result.

## Recipe: add a new CLI command

Using the existing `tags` command as a model:

1. **Declare the command** in `src/cli/args.ts`: add the name to `CommandName` and `COMMAND_NAMES` (and `COMMAND_ALIASES` if a short form makes sense). Accept any new value flags in `VALUE_FLAGS` and boolean flags in `parseArgs`, and include payload flags in `hasPayloadOptions` so `help`/`version` reject them.
2. **Write help text** in `src/cli/help.ts` under `COMMAND_HELP`.
3. **Implement the handler** in `src/cli/commands.ts`:
   - validate positional counts (`assertPositionalCount`) and reject unsupported options (`rejectUnsupportedOptions`) so misuse raises `UsageError` (exit code `2`);
   - parse numeric options with the existing limit/integer helpers;
   - call the matching `NotesService` method;
   - render text lines via `src/cli/render.ts`, or JSON when `invocation.json` is set.
4. **Add service support** if the command needs new domain logic (see the next recipe). Keep the handler free of storage logic.
5. **Test**:
   - parser cases in `tests/args.test.ts`;
   - contract tests in `tests/cli/contract.test.ts` (stdout/stderr separation, exit codes, JSON shape, option validation);
   - a lifecycle test in `tests/cli/invocation.test.ts` when the command should be verified through the child process.
6. **Document** the command in the README command table and examples, and add a `CHANGELOG.md` entry.

## Recipe: add a query, tag or batch behavior

1. **Extend the models** in `src/core/models/features.ts`: add option/result interfaces and, if the feature is enumerated, a frozen constant list (`TAG_FILTER_MODES`, `SORT_ORDERS`, `BATCH_MODES`, `BATCH_ACTIONS`). Export new symbols from `models/index.ts` and `features/index.ts`.
2. **Implement the pure logic** in the relevant feature module (`tags.ts`, `search.ts` or `batch.ts`). Follow the existing contracts:
   - validate every input at the top of the function using `src/core/validators.ts`;
   - normalize strings with `src/utils/text.ts` (`canonicalText`, `normalizeForSearch`, `normalizeTagText`) and sort with `compareStrings`, never `localeCompare`;
   - never mutate input arrays or notes; return new arrays/frozen objects;
   - use `ValidationError` for invalid criteria, `NotFoundError` for missing targets where appropriate.
3. **Expose it through `NotesService`** (`src/core/notes-service.ts`): normalize criteria before reading the store, skip writes when nothing changes, and validate new options in the constructor if they affect configuration.
4. **Wire CLI flags** in `src/cli/args.ts`, `src/cli/help.ts` and `src/cli/commands.ts`, adding output rendering in `src/cli/render.ts` if the result shape is new.
5. **Test edge cases** in `tests/unit/features-*.test.ts` (Unicode, duplicates, empty sets, deterministic ordering, clock skew, limits) plus service-level tests in `tests/unit/notes-service.test.ts` and CLI coverage in `tests/cli/contract.test.ts`.
6. **Document** the edge-case table in `README.md` and add a `CHANGELOG.md` entry.

## Recipe: add a configuration field

1. **Bundled default**: add the key to `config/default.json`. This file is the single source of defaults and is validated by the same schema as user overrides.
2. **Types**: extend the relevant section interface in `src/core/models/config.ts` (`StorageConfig`, `NotesConfig`, `OutputConfig`). If `NotesService` needs the value, add it to `NotesSettings` and `toNotesSettings`.
3. **Validation** in `src/core/config.ts`:
   - add the key to `SECTION_KEYS` so `mergeConfig` accepts overrides and unknown-key checks allow it;
   - validate type, range and cross-field constraints in `validateConfig`, throwing `ConfigError` with the failing path (for example `config.notes.newField`);
   - if the value constrains ids/paths, reuse `src/utils/ids.ts` or `src/utils/paths.ts` instead of writing new predicates.
4. **Consume the setting** from the model layer or `NotesSettings` — never read the raw file directly.
5. **Test** defaults and override merging in `tests/config.test.ts` and `tests/unit/validators.test.ts` / `tests/integration/config-boundaries.test.ts` (missing, wrong type, out-of-range, unknown key).
6. **Document** the field in the README configuration section and `CHANGELOG.md`.

## Recipe: add a validation rule or error code

- **Reusable guard**: add `requireXyz` / `rejectXyzKeys` to `src/core/validators.ts`, built over `src/utils/validate.ts` and primitives where possible. Throw `ValidationError` (or `ConfigError` when validating configuration) with structured `details`, and test it in `tests/unit/validators.test.ts`.
- **New error code**: extend `ERROR_CODES` and `ALL_ERROR_CODES` in `src/core/errors.ts`, add or reuse an `AppError` subclass, and make sure `serializeError` / `toJSON` keep working. Exit code mapping lives in `src/cli/main.ts` (`UsageError` → `2`, all other `AppError` → `1`); make sure an intentional new code is classified correctly, and add coverage in `tests/unit/errors.test.ts` and `tests/cli/contract.test.ts`.

## Recipe: add a storage backend

1. **Implement the port** from `src/core/store.ts`:

   ```ts
   export interface NoteStore {
     readAll(): Promise<Note[]>;
     writeAll(notes: readonly Note[]): Promise<void>;
     describe(): string;
   }
   ```

2. **Reuse the IO building blocks** under `src/io/`:
   - `read.ts` (`readUtf8FileBounded`) for bounded reads with structured outcomes (`ok`, `missing`, `too-large`, `directory`);
   - `atomic.ts` (`atomicWriteFile`, `atomicWriteFileResult`) for temp-file + `fsync` + rename writes;
   - `paths.ts` (`resolveWithinBase`, `requireFilePath`) for lexical path containment;
   - `runtime.ts` (`normalizeIoOptions`, `withTimeout`, `withRetry`) for validated options, timeouts and bounded retries;
   - `errors.ts` (`classifyIoError`, `createStorageError`, `toStorageError`) for errno-to-domain mapping with structured details (`operation`, `filePath`, `kind`, `code`, `retryable`, `hint`);
   - `result.ts` (`Result`, `ok`, `err`, `tryResult`) if you also expose `*Result` APIs alongside throwing ones.
3. **Validate before touching external state**: validate options and notes first, map raw failures to `StorageError` (or `ConfigError` for configuration), never leak raw errno errors.
4. **Wire the backend** in `src/cli/context.ts`, which resolves the data directory, constructs the store with `rootDir`, and passes it to `NotesService`.
5. **Test** the adapter in `tests/integration/` using real temporary directories (`mkdtemp` + `t.after(() => rm(dir, { recursive: true, force: true }))`), covering empty/missing data, round-trips, corrupt data, oversized input, path escape attempts and failures that must preserve previous content.

## Recipe: tune IO hardening or add an option

1. Add shared bounds/defaults to `src/core/constants.ts` (or the IO module constant if strictly local).
2. Extend `normalizeIoOptions` in `src/io/runtime.ts`: reject unknown keys, non-integers, unsafe integers and out-of-range values with `ValidationError`.
3. Thread the option through the adapter constructors (`FileNoteStore`, `loadConfig`, `atomicWriteFile`) and keep throwing and `*Result` variants consistent.
4. Update tests in `tests/unit/io-errors.test.ts` / `tests/io.test.ts` and `tests/integration/io-boundaries.test.ts`, then document the new option in the README.

## Definition of done

- [ ] Logic lives in the correct layer; no forbidden imports (`core` never imports `cli`/`io`; `utils` stays dependency-free apart from `core/errors.ts`).
- [ ] Inputs are validated at the boundary with a typed `AppError` and structured `details`.
- [ ] Unit tests cover pure behavior and edge cases; integration tests cover filesystem/config boundaries when touched; CLI contract tests cover new flags/commands and exit codes.
- [ ] `npm test` passes with coverage thresholds from `config/coverage.json` (lines 95%, functions 95%, branches 90%).
- [ ] `README.md`, the relevant guide in `docs/`, and `CHANGELOG.md` are updated.
