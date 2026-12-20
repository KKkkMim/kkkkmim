# kkkkmim

Personal developer notes CLI and sandbox — a dependency-light Node.js (TypeScript, ESM) project that stores notes in a single JSON file and is organized as a testable, layered architecture.

- Zero runtime dependencies; runs `.ts` sources directly through Node.js native type stripping (no build step).
- Strict validation at every boundary with a typed error model and predictable exit codes.
- Hardened I/O: bounded reads, atomic writes with `fsync`, path containment, timeout/retry guards and structured `Result` APIs.
- Tagging, Unicode-aware full-text search, tag statistics and atomic batch operations.

## Highlights

- Create, list, show, search, tag and remove notes from a single JSON file.
- Strict validation for titles, bodies, tags, ids and timestamps; unknown keys are rejected.
- Tag filtering (`--tag`), id-prefix matching and case-insensitive, NFC-normalized full-text search.
- Tag statistics (`tags`) and multi-tag filters (`--all-tags` to require every tag).
- Structured search/filtering with `--sort recency|title|id` and deterministic, locale-independent ordering.
- Batch operations (`batch remove|tag|untag`) with atomic `strict` (default) or `--best-effort` execution.
- Layered configuration: bundled defaults in `config/default.json`, optional partial user overrides via `--config`.
- Machine-readable JSON output (`--json`) and a `config` command that prints the resolved configuration.
- Typed error model (`AppError` hierarchy) mapped to stable exit codes.
- Hardened I/O boundary: errno-to-domain error mapping, size-bounded reads, atomic writes with `fsync`, path containment checks, per-operation timeouts with bounded retries, and structured `Result` APIs (`loadConfigResult`, `readAllResult`, `writeAllResult`, `atomicWriteFileResult`).

## Architecture overview

```text
src/cli  ──▶ src/io ──▶ src/core ──▶ src/utils
   │                       ▲
   └───────────────────────┘
```

- **`src/cli/`** — thin executable and presentation layer: argument parsing (`args.ts`), command handlers (`commands.ts`), dependency composition (`context.ts`), rendering (`render.ts`, `io.ts`, `help.ts`), exit-code mapping (`main.ts`, `constants.ts`) and the executable stub (`index.ts`).
- **`src/io/`** — adapters around the outside world: configuration loading (`config.ts`), the atomic JSON store (`file-store.ts`), atomic writes (`atomic.ts`), bounded reads (`read.ts`), lexical path containment (`paths.ts`), timeout/retry guards (`runtime.ts`), errno mapping (`errors.ts`) and `Result` helpers (`result.ts`).
- **`src/core/`** — domain model and use cases: error hierarchy (`errors.ts`), boundary validators (`validators.ts`), configuration validation (`config.ts`), constants (`constants.ts`), pure models (`models/`), note normalization/validation (`note.ts`), immutable collection helpers (`note-collection.ts`), query helpers (`note-query.ts`), tag/search/batch features (`features/`) and `NotesService` orchestration (`notes-service.ts`). The `NoteStore` port lives in `store.ts`.
- **`src/utils/`** — small side-effect-free primitives: validation, ids, dates, paths, Unicode text helpers and back-compatible error re-exports.

The dependency direction is `cli → io → core → utils` and `cli → core`; `core` never imports from `cli` or `io`. Every boundary validates its input and fails with a typed error carrying a stable code and structured details.

See [`docs/architecture.md`](docs/architecture.md) for the full layer breakdown, request lifecycle and validation boundary table.

## Requirements

- Node.js `>= 22.18.0` (runs `.ts` files directly through native type stripping; ESM and the built-in `node:test` runner only).
- No install or build step is required — there are no runtime or dev dependencies.

## Setup

```bash
# 1. Verify Node.js (22.18.0 or newer)
node --version

# 2. From the repository root, run the CLI directly
node src/cli/index.ts --version

# 3. Optional: expose the `kkkkmim` binary declared in package.json "bin"
npm link
kkkkmim --version

# 4. Optional: run the full test suite with coverage gates
npm test
```

Notes are stored in `<home>/<config.storage.directory>/<config.storage.fileName>` — by default `~/.kkkkmim/notes.json`. Override the location for a single run with `--data-dir <path>`, and point at a partial user configuration with `--config <path>`.

## Usage

### Commands

| Command | Description | Key options |
| --- | --- | --- |
| `add` | Create a note | `-t, --title <text>` (required), `-b, --body <text>`, `-g, --tag <tag>` (repeatable) |
| `list` | List notes, most recently updated first | `-l, --limit <n>`, `-g, --tag <tag>` |
| `show <id-or-prefix>` | Print one note | |
| `search [query...]` | Search title, body and tags; query optional with `--tag` | `-l, --limit <n>`, `-g, --tag <tag>` (repeatable), `--all-tags`, `-s, --sort recency\|title\|id` |
| `tags` | List tags with usage counts, most used first | `--min-count <n>`, `-l, --limit <n>` |
| `batch <remove\|tag\|untag> <id...>` | Apply remove/tag/untag to several notes in one write | `-g, --tag <tag>` (repeatable, required for tag/untag), `--best-effort` |
| `remove <id-or-prefix>` | Delete one note | |
| `config` | Print the resolved configuration as JSON | |
| `help [command]` | Show general or command help | `-h, --help` |
| `version` | Print the version | `-v, --version` |

Command aliases: `ls` → `list`, `rm` → `remove`, `get` → `show`, `find` → `search`.

### Global options

| Option | Description |
| --- | --- |
| `-j, --json` | Print machine-readable JSON output |
| `--data-dir <path>` | Directory holding the notes file (default: `<home>/<config.storage.directory>`) |
| `--config <path>` | Partial JSON config merged over `config/default.json` |
| `-h, --help` | Show help (also works per command, e.g. `add --help`) |
| `-v, --version` | Print the version |

Options accept both `--flag value` and `--flag=value` forms; `--` ends option parsing so remaining tokens are treated as positionals.

### Examples

```bash
# Create notes and inspect them
kkkkmim add --title "Release checklist" --body "Run the full test suite" --tag work --tag release
kkkkmim list
kkkkmim show <id-prefix>              # a unique id prefix is enough
kkkkmim search release
kkkkmim remove <id>

# JSON output for automation
kkkkmim add --title "Deploy notes" --body "Check CI first" --tag ops --json
kkkkmim list --json --limit 5
kkkkmim show <id> --json
kkkkmim search deploy --json

# Tag filtering (tags are trimmed, NFC-composed, lowercased and de-duplicated)
kkkkmim list --tag ops

# Tag statistics
kkkkmim tags --min-count 2
kkkkmim tags --json

# Tag-only and multi-tag search (any tag by default, --all-tags requires every tag)
kkkkmim search --tag ops --tag work
kkkkmim search --tag ops --tag work --all-tags --sort title
kkkkmim search --tag ops --sort id --limit 10

# Batch operations (strict by default; --best-effort skips missing ids)
kkkkmim batch tag --tag reviewed <id1> <id2>
kkkkmim batch untag --tag reviewed <id1> <id2>
kkkkmim batch remove <id1> <id2> --best-effort

# Custom data directory and user config
kkkkmim config --config ./my-config.json
kkkkmim list --config ./my-config.json --data-dir ./notes-data
```

## Project layout

```text
.
├── config/
│   ├── coverage.json         # test coverage include/exclude patterns and thresholds
│   └── default.json          # bundled default configuration (single source of defaults)
├── docs/
│   └── architecture.md       # layering, data flow, extension guide
├── scripts/
│   └── test.mjs              # dependency-free suite runner with coverage gates
├── src/
│   ├── core/                 # domain logic; no CLI or filesystem concerns
│   │   ├── constants.ts      # shared constants (limits, bounds, versions)
│   │   ├── config.ts         # validateConfig, sanitizeConfig, mergeConfig, freezeConfig
│   │   ├── errors.ts         # AppError hierarchy, error codes, toAppError/serializeError
│   │   ├── validators.ts     # reusable boundary guards (objects, strings, ranges, ids, keys)
│   │   ├── models/           # pure type definitions and projections
│   │   │   ├── config.ts     # AppConfig types, toNotesSettings
│   │   │   ├── note.ts       # Note/NoteSummary types, DEFAULT_NOTE_LIMITS
│   │   │   ├── features.ts   # TagStat, filter criteria, batch result types and mode constants
│   │   │   └── index.ts      # barrel exporting all models
│   │   ├── features/         # tagging, search/filtering and batch features
│   │   │   ├── tags.ts       # tag filter normalization, any/all filtering, tag statistics
│   │   │   ├── search.ts     # criteria normalization, filterNotes, deterministic sorting
│   │   │   ├── batch.ts      # batch remove/tag/untag with strict/best-effort modes
│   │   │   └── index.ts      # barrel exporting feature APIs and types
│   │   ├── note.ts           # field normalization, note construction, validation
│   │   ├── note-collection.ts# immutable collection helpers (append, remove, ids)
│   │   ├── note-query.ts     # resolveNote, sorting, filtering, search, summaries
│   │   ├── notes-service.ts  # use cases: add, list, get, search, filter, listTags, batch*
│   │   └── store.ts          # NoteStore port implemented by io adapters
│   ├── io/                   # adapters around the outside world
│   │   ├── atomic.ts         # atomic writes (temp file + fsync + rename) and *Result wrapper
│   │   ├── config.ts         # bounded loading of bundled + user configuration (+ *Result variants)
│   │   ├── errors.ts         # errno classification, hints, StorageError/ConfigError mapping
│   │   ├── file-store.ts     # atomic JSON NoteStore with size limits, rootDir and *Result methods
│   │   ├── paths.ts          # lexical path safety checks and rootDir containment
│   │   ├── read.ts           # bounded UTF-8 reader with structured outcomes
│   │   ├── result.ts         # Result<T, E> helpers used by structured IO APIs
│   │   └── runtime.ts        # timeout/retry guards and IO option normalization
│   ├── cli/                  # thin entry point and presentation
│   │   ├── index.ts          # executable entry (`#!/usr/bin/env node`)
│   │   ├── main.ts           # argument dispatch + exit code mapping
│   │   ├── context.ts        # composition: config, data dir, store, service
│   │   ├── constants.ts      # process exit codes
│   │   ├── args.ts           # pure argument parser and payload-option guard
│   │   ├── commands.ts       # command handlers over NotesService
│   │   ├── help.ts           # help text
│   │   ├── render.ts         # text/JSON rendering
│   │   ├── io.ts             # stdout/stderr abstraction
│   │   └── version.ts        # app name and version constants
│   └── utils/                # reusable primitives (no CLI/IO imports)
│       ├── dates.ts          # ISO timestamp validation, requirements and formatting
│       ├── errors.ts         # back-compat re-exports of the core error helpers
│       ├── ids.ts            # id generation, validation, prefix bounds
│       ├── paths.ts          # plain file name and safe relative path predicates
│       ├── text.ts           # Unicode NFC normalization and deterministic string ordering
│       └── validate.ts       # primitive string/integer/array guards
└── tests/                    # node:test suites + shared fixtures/helpers
    ├── *.test.ts             # root suites (args, config, boundaries, CLI, features, IO, store)
    ├── fixtures.ts           # config/note builders, MemoryStore, createTestService, IO capture
    ├── fixtures/             # shared sample note data
    ├── helpers/              # coded-error assertions, fixed clocks, id sequence generators
    ├── integration/          # temp-dir config, file-store and service boundary suites
    ├── cli/                  # CLI contract and child-process invocation suites
    └── unit/                 # focused unit suites for core logic, IO helpers and the test runner
```

Dependency direction: `cli → core → utils` and `cli → io → core`. The `core` layer never imports from `cli` or `io`. `core/note.ts`, `core/config.ts` and `core/notes-service.ts` re-export the model types and helpers from their new modules (`core/models/`, `core/note-query.ts`) so existing imports stay stable.

## Tagging, search and batch behavior

The feature modules under `src/core/features/` define explicit edge-case behavior, exposed through `tags`, `search` and `batch`:

| Feature | Edge case | Behavior |
| --- | --- | --- |
| Tag normalization | Case and Unicode form | Tags are trimmed, NFC-composed and lowercased; `É` and `e\u0301` collapse to `é` |
| Tag filters | Duplicates | Repeated filters collapse; the canonical filter set is sorted, so input order does not matter |
| Tag filters | Empty set | A request with no tags matches **no** notes (never "match everything"); the CLI rejects an empty tag list with `USAGE_ERROR` |
| Tag filters | Combination | `any` by default; `--all-tags` requires every filter tag |
| Tag stats (`tags`) | Blank tags | Ignored; each tag counts at most once per note |
| Tag stats (`tags`) | Ordering | Count descending, then tag ascending (UTF-16 code unit order, independent of host locale) |
| Search | Empty query | A query with no `--tag` filter fails (`USAGE_ERROR` in the CLI, `VALIDATION_ERROR` in the service); a blank query with filters is treated as absent |
| Search | Unicode | Queries and note text are compared after NFC composition and lowercasing |
| Search | Ordering | `--sort recency` (default), `title` or `id`; ties fall back to recency and then id |
| Batch (`batch`) | Missing targets | `strict` (default) fails before any write with `NOT_FOUND`; `--best-effort` skips missing targets and reports them in `skipped` |
| Batch (`batch`) | Ambiguous prefixes | Always fail with `VALIDATION_ERROR`, even in best-effort mode |
| Batch (`batch`) | Duplicates | Repeated targets (full id plus prefix) collapse and apply once; repeated tags collapse |
| Batch (`batch`) | Empty input | An empty target list or empty tag set is a no-op that performs no write |
| Batch (`batch`) | No effective change | Notes that already satisfy the request are listed in `unchanged`; their `updatedAt` is not bumped and nothing is written |
| Batch (`batch`) | Clock skew | `updatedAt` never moves backwards: an older clock keeps the existing timestamp |
| Batch (`batch`) | Limits | At most 500 targets per batch, at most `notes.maxTags` unique tags, and a tag addition that would exceed `notes.maxTags` fails the batch before writing |

Backward-compatible defaults are preserved: `search <query>` still works without filters, `list` still accepts at most one `--tag`, tag order on note creation keeps the input order, and `sortByRecency` produces the same ordering as before. New tags added by `batch tag` are appended in sorted order after the note's existing tags.

## Configuration

Defaults live in [`config/default.json`](config/default.json):

```json
{
  "version": 1,
  "storage": { "fileName": "notes.json", "directory": ".kkkkmim" },
  "notes": {
    "maxTitleLength": 120,
    "maxBodyLength": 5000,
    "maxTagLength": 32,
    "maxTags": 10,
    "defaultListLimit": 20,
    "maxListLimit": 200,
    "idPrefix": "n",
    "idLength": 8
  },
  "output": { "dateFormat": "iso", "prettyJson": true }
}
```

User configuration files are partial: any subset of keys is merged over the defaults and the merged result is validated. Unknown keys, missing required values, prototype-polluting keys (`__proto__`, `constructor`, `prototype`), unsafe integers and out-of-range values are rejected with `CONFIG_ERROR`, and the message names the failing path (for example `config.notes.maxTags: is required (missing value)`).

Loaded configurations are passed through `sanitizeConfig`, which validates, normalizes and deep-freezes the document so shared settings cannot be mutated accidentally. The bundled `config/default.json` is validated by the same schema, so defaults cannot drift from the validation rules.

Configuration reads are bounded by default (`maxBytes: 262144`, `timeoutMs: 5000`, `retries: 2`, `retryDelayMs: 25`). Advanced callers can tune these via `loadConfig(path, { maxBytes, timeoutMs, retries, retryDelayMs })` or use `loadConfigResult` / `loadDefaultConfigResult`, which return `{ ok: true, value }` or `{ ok: false, error }` instead of throwing. Configuration paths must be non-empty, non-null-byte file paths without a trailing directory separator; a directory path is reported as `EISDIR`.

```json
{
  "notes": { "defaultListLimit": 5 },
  "output": { "dateFormat": "date", "prettyJson": false }
}
```

- `storage.fileName` must be a plain file name (no path separators).
- `storage.directory` must be a safe relative path; it is resolved against the home directory unless `--data-dir` is given.
- `notes.idPrefix` may contain letters and digits only; `idLength` must be between 4 and 64.
- `output.dateFormat` accepts `iso`, `date` (`YYYY-MM-DD`) or `datetime` (`YYYY-MM-DD HH:MM:SS UTC`).

## Data format

Notes are persisted atomically (write to a temporary file, then rename) as:

```json
{
  "version": 1,
  "notes": [
    {
      "id": "n-a1b2c3d4",
      "title": "Release checklist",
      "body": "Run the full test suite",
      "tags": ["release", "work"],
      "createdAt": "2026-12-16T14:06:01.000Z",
      "updatedAt": "2026-12-16T14:06:01.000Z"
    }
  ]
}
```

A missing file is treated as an empty note list. Invalid JSON, an unsupported format version, invalid records or duplicate ids are reported as `STORAGE_ERROR` and never silently overwritten.

Write pipeline: `FileNoteStore` validates and encodes the notes before touching the filesystem, creates parent directories, writes `<file>.<pid>.<random>.tmp` with exclusive creation, optionally calls `fsync`, then renames the temp file over the destination. Any failure removes the temporary file, leaves the previous file intact and is mapped to `StorageError`. Reads are bounded by `maxBytes` (default 32 MiB) and both reads and writes are wrapped in per-attempt timeouts with bounded retries for transient errors (`EBUSY`, `EAGAIN`, `EPERM`, `EACCES`, ...).

`FileNoteStore` accepts a third `options` argument: `{ timeoutMs, retries, retryDelayMs, maxBytes, rootDir }`. When `rootDir` is set, the resolved file path must stay inside it (relative paths resolve against `rootDir`; `..` escapes and absolute paths outside are rejected with `VALIDATION_ERROR`). The CLI wires `rootDir` to the resolved data directory as defense-in-depth. `readAllResult()` and `writeAllResult()` return structured `{ ok, value | error }` results; `readAll()` / `writeAll()` unwrap them and throw the stored error.

## Error handling and exit codes

| Exit code | Meaning |
| --- | --- |
| `0` | Success |
| `2` | Usage error (`USAGE_ERROR`): bad command, unknown option, missing/invalid option value |
| `1` | Any other failure: `VALIDATION_ERROR`, `NOT_FOUND`, `STORAGE_ERROR`, `CONFIG_ERROR`, unexpected errors |

Errors are printed to stderr as `<CODE>: <message>`. Notes are addressed by full id or by a unique id prefix; ambiguous prefixes fail with `VALIDATION_ERROR` listing the matching ids.

All expected failures derive from `AppError` (`ValidationError`, `NotFoundError`, `StorageError`, `ConfigError`, `UsageError`). Each instance carries:

- a stable `code` (`VALIDATION_ERROR`, `NOT_FOUND`, `STORAGE_ERROR`, `CONFIG_ERROR`, `USAGE_ERROR`);
- frozen, structured `details` describing the offending field/value (for example `{ path, received }`);
- an optional `cause` when a lower-level error is wrapped by `toAppError`;
- `toJSON()` / `serializeError()` for JSON-safe diagnostics without stack traces.

Boundary guards live in `src/core/validators.ts` (`requireObject`, `requirePresent`, `requireBoundedString`, `requireText`, `requireChoice`, `requireIntegerInRange`, `requireLimit`, `requireFunction`, `requireArray`, `requireIdentifier`, `requirePrefix`, `rejectUnknownKeys`). Note input, stored notes, collection/query helpers and `NotesService` validate their inputs before doing any work or touching storage, so invalid requests fail fast with an actionable `ValidationError`. Note records and input objects reject unknown keys to catch typos early.

I/O failures are mapped in `src/io/errors.ts` (`classifyIoError`, `createStorageError`, `createConfigError`, `IoTimeoutError`) and carry structured details: `operation` (`read`, `parse`, `write`, `mkdir`, `rename`, `stat`, ...), `filePath`, `kind` (`not-found`, `permission`, `busy`, `no-space`, `is-directory`, `not-directory`, `invalid-path`, `invalid-options`, `invalid-data`, `too-large`, `timeout`, `aborted`, `unknown`), `code` (errno or synthetic code such as `EFBIG`), `retryable` and an actionable `hint` when known. `src/io/result.ts` provides `Result<T, E>`, `ok`, `err`, `isOk`, `isErr`, `mapResult`, `mapError`, `unwrapOr`, `unwrapResult`, `getResultError` and `tryResult` for the `*Result` IO APIs. Path containment is enforced by `src/io/paths.ts` (`isPathWithinBase`, `resolveWithinBase`, `requireFilePath`, `resolveFilePath`); the checks are lexical, so symlinks pointing outside a base directory are not detected.

## Testing

```bash
npm test                            # all suites, coverage thresholds enforced
npm run test:unit                   # tests/unit/*.test.ts
npm run test:integration            # tests/integration/*.test.ts
npm run test:cli                    # tests/cli/*.test.ts
npm run test:coverage               # alias for `npm test` (explicit coverage run)
node scripts/test.mjs --no-coverage # skip coverage gates for a faster local run
```

`scripts/test.mjs` is a dependency-free runner over `node --test`. By default it runs the root suites (`tests/*.test.ts`) plus `tests/unit/`, `tests/integration/` and `tests/cli/`, and enforces the thresholds in [`config/coverage.json`](config/coverage.json): lines 95%, functions 95% and branches 90% over `src/**/*.ts` (excluding the `src/cli/index.ts` executable stub, which is exercised in child processes). A threshold miss makes the runner exit non-zero. Use `--root`, `--unit`, `--integration`, `--cli` or `--all` to narrow or select suites; invalid coverage configuration aborts the run.

- `tests/unit/`: focused suites for validators and primitive guards (`validators.test.ts`, `utils.test.ts`), errors and `Result` helpers (`errors.test.ts`, `io-errors.test.ts`, `result.test.ts`), note models/queries (`note.test.ts`, `note-query.test.ts`), feature modules (`features-tags.test.ts`, `features-search.test.ts`, `features-batch.test.ts`), `NotesService` orchestration (`notes-service.test.ts`) and the test runner itself (`test-runner.test.ts`).
- `tests/integration/`: `config-boundaries.test.ts` loads real override files against `config/default.json` and covers missing/malformed/oversized/invalid-schema inputs and I/O option bounds; `io-boundaries.test.ts` drives `FileNoteStore` and `NotesService` over temporary directories, covering persistence round-trips, nested directory creation, corrupt/invalid/oversized documents, path containment, failed writes that preserve existing content and no-op failure paths.
- `tests/cli/`: `contract.test.ts` asserts exit codes, stdout/stderr separation, error formatting, JSON shapes, flag/alias/`--` handling and help/version short-circuiting in-process; `invocation.test.ts` spawns `src/cli/index.ts` as a real child process to verify the executable entry point, relative `--data-dir`/`--config` resolution and process exit codes.

Shared setup lives in `tests/fixtures.ts` (`makeConfig`, `makeNote`, `MemoryStore`, `createTestService`, `captureIo`), `tests/fixtures/sample-notes.ts` (shared sample notes) and `tests/helpers/index.ts` (coded-error assertions, fixed clocks, id-sequence generators).

See [`docs/architecture.md`](docs/architecture.md) for layering details and [CHANGELOG.md](CHANGELOG.md) for change history.
