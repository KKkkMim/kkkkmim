# Testing guide

This project uses Node.js's built-in test runner (`node:test`) with `node:assert/strict` and a small dependency-free wrapper, [`scripts/test.mjs`](../scripts/test.mjs), that runs the selected suites and enforces coverage thresholds from [`config/coverage.json`](../config/coverage.json).

## Quick reference

```bash
npm test                            # all suites + coverage gates
npm run test:unit                   # tests/unit/*.test.ts
npm run test:integration            # tests/integration/*.test.ts
npm run test:cli                    # tests/cli/*.test.ts
npm run test:coverage               # explicit coverage run (same as npm test)
node scripts/test.mjs --no-coverage # all suites, skip coverage gates
node scripts/test.mjs --root        # tests/*.test.ts only
node scripts/test.mjs --help        # runner usage
```

Requirements: Node.js `>= 22.18.0`. No packages are installed; everything runs from source (`.ts` files are executed directly via native type stripping).

## Test runner flags

`scripts/test.mjs` accepts the following flags (combine suite flags freely; the canonical order is `root`, `unit`, `integration`, `cli`):

| Flag | Effect |
| --- | --- |
| `--all` | Run every suite (default when no suite flag is given) |
| `--root` | Run `tests/*.test.ts` |
| `--unit` | Run `tests/unit/*.test.ts` |
| `--integration` | Run `tests/integration/*.test.ts` |
| `--cli` | Run `tests/cli/*.test.ts` |
| `--coverage` | Enforce coverage thresholds from `config/coverage.json` (default) |
| `--no-coverage` | Run tests without the coverage gate |
| `-h`, `--help` | Print runner usage and exit `0` |

Runner exit codes:

- `0` — all selected suites passed and coverage gates (if enabled) were met.
- `1` — test failures, a coverage threshold miss, an invalid coverage config, or no matching test files.
- `2` — unknown runner flag or usage error.

Suite discovery is non-recursive: each suite directory is scanned for files ending in `.test.ts`. Files are passed to `node --test` as paths relative to the repository root; the child process runs with the repo root as its working directory.

## Coverage gates

Coverage is configured in [`config/coverage.json`](../config/coverage.json):

```json
{
  "version": 1,
  "include": ["src/**/*.ts"],
  "exclude": ["src/cli/index.ts"],
  "thresholds": { "lines": 95, "functions": 95, "branches": 90 }
}
```

When coverage is enabled, the runner validates this file (JSON object; non-empty `include` string array; optional `exclude` string array; numeric `thresholds.lines`, `thresholds.functions`, `thresholds.branches` between 0 and 100) and forwards it to Node:

```text
node --test --experimental-test-coverage
  --test-coverage-include=src/**/*.ts
  --test-coverage-exclude=src/cli/index.ts
  --test-coverage-lines=95 --test-coverage-functions=95 --test-coverage-branches=90
  <test files...>
```

`src/cli/index.ts` is excluded because it is a thin executable stub that delegates to `src/cli/main.ts`; it is exercised end-to-end by the child-process suite in `tests/cli/invocation.test.ts`.

Notes:

- A threshold miss makes `npm test` exit non-zero. Prefer adding meaningful tests over lowering the thresholds; if a threshold is changed intentionally, update `config/coverage.json` and note it in `CHANGELOG.md`.
- Invalid or unreadable coverage configuration aborts the run with a `test runner: invalid coverage config: ...` message on stderr (exit code `1`) before any tests execute.
- Use `--no-coverage` for faster local iteration; CI and final checks should run `npm test` with gates enabled.

## Suites

| Suite | Location | Purpose |
| --- | --- | --- |
| root | `tests/*.test.ts` | Module-level suites for args, config, errors, validators, models, notes, queries, features, file store, IO helpers, service and `main()` flows |
| unit | `tests/unit/*.test.ts` | Focused tests for pure validators/primitives, error hierarchy and errno mapping, `Result` helpers, note/query helpers, feature modules, `NotesService` and the test runner itself |
| integration | `tests/integration/*.test.ts` | Real filesystem and configuration boundaries using temporary directories (`config-boundaries.test.ts`, `io-boundaries.test.ts`) |
| cli | `tests/cli/*.test.ts` | In-process CLI contract (`contract.test.ts`) and real child-process invocation of `src/cli/index.ts` (`invocation.test.ts`) |

Useful starting points:

- Pure rule changed? Add or extend a `tests/unit/*.test.ts` suite (for example `features-tags.test.ts`, `features-search.test.ts`, `features-batch.test.ts`).
- Validator, config schema or error mapping changed? Extend `tests/unit/validators.test.ts`, `tests/unit/errors.test.ts`, `tests/unit/io-errors.test.ts`, `tests/config.test.ts` or `tests/integration/config-boundaries.test.ts`.
- Store, atomic write, path containment or size limit changed? Extend `tests/io.test.ts`, `tests/file-store.test.ts` and `tests/integration/io-boundaries.test.ts`.
- CLI flag, error formatting, output shape or exit code changed? Extend `tests/args.test.ts`, `tests/cli/contract.test.ts` and, for the executable entry point, `tests/cli/invocation.test.ts`.

## Shared fixtures and helpers

[`tests/fixtures.ts`](../tests/fixtures.ts) provides deterministic builders:

| Export | Description |
| --- | --- |
| `FIXED_NOW` | Fixed timestamp (`2026-12-19T12:00:00.000Z`) for deterministic clocks |
| `makeConfig(patch?)` | Builds a full `AppConfig` from the default values, with optional partial `storage`, `notes` and `output` patches |
| `makeNote(overrides?)` | Builds a frozen `Note` with sensible defaults (`id: 'n-00000001'`, title `Sample note`, body `Sample body`, tag `dev`, timestamps `2026-01-01T00:00:00.000Z`) |
| `MemoryStore` | In-memory `NoteStore` implementation that counts `reads` and `writes` (use the counters to assert fail-fast/no-write behavior) |
| `createTestService(options?)` | Wires a `NotesService` over a `MemoryStore` (or supplied store/config) with a fixed clock and deterministic sequence ids; returns `{ service, store, config }` |
| `captureIo()` | Returns `{ io, stdout, stderr, text(), errorText() }` for in-process CLI tests |

[`tests/fixtures/sample-notes.ts`](../tests/fixtures/sample-notes.ts) holds shared sample notes for search/tag/statistics cases.

[`tests/helpers/index.ts`](../tests/helpers/index.ts) provides error and determinism helpers:

- `isCodedError(error, code, pattern?)` — predicate checking `AppError` subclass, `error.code` and an optional message pattern.
- `expectValidation`, `expectNotFound`, `expectStorage`, `expectConfig`, `expectUsage` — ready-made predicates for `assert.throws` / `assert.rejects`.
- `assertCodedError(fn, code, pattern?)` and `assertRejectsCoded(promise, code, pattern?)` — assert a thrown error/rejection is an `AppError` with the expected `ERROR_CODES` value and return it for further assertions.
- `fixedClock(date)` and `sequenceIdGenerator([...ids])` — deterministic `now` and `generateId` dependencies for service tests.

## Writing tests

- Name files `<topic>.test.ts` directly inside the suite directory (`tests/`, `tests/unit/`, `tests/integration/` or `tests/cli/`); the runner does not scan nested directories.
- Import sources with explicit `.ts` extensions (`../../src/core/errors.ts`) and use `node:test` + `node:assert/strict`.
- Keep tests deterministic: inject `now` and `generateId` (via `createTestService` or explicit options), never depend on wall-clock time, host locale or real user home directories.
- Prefer testing pure rules in `tests/unit/` with minimal fixtures, and test failure paths explicitly — assert the error code, message pattern and that no writes occurred (`store.writes === 0`).

### Unit test example

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERROR_CODES } from '../../src/core/errors.ts';
import { normalizeTag } from '../../src/core/note.ts';
import { createTestService, makeConfig, makeNote } from '../fixtures.ts';
import { assertRejectsCoded } from '../helpers/index.ts';

test('normalizeTag trims, composes and lowercases', () => {
  assert.equal(normalizeTag('  Release ', makeConfig().notes), 'release');
});

test('add rejects a blank title without writing', async () => {
  const { service, store } = createTestService({ notes: [makeNote()] });
  await assertRejectsCoded(
    service.add({ title: '   ' }),
    ERROR_CODES.VALIDATION_ERROR,
  );
  assert.equal(store.writes, 0);
});
```

### Integration test example

Integration suites use real temporary directories and clean them up through `t.after`:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotesService } from '../../src/core/notes-service.ts';
import { loadConfig } from '../../src/io/config.ts';
import { FileNoteStore } from '../../src/io/file-store.ts';
import { sequenceIdGenerator } from '../helpers/index.ts';

test('notes round-trip through real config and file store', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kkkkmim-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const overridePath = join(dir, 'user.json');
  await writeFile(overridePath, JSON.stringify({ notes: { defaultListLimit: 2 } }), 'utf8');
  const config = await loadConfig(overridePath);

  const dataDir = join(dir, 'data');
  const store = new FileNoteStore(join(dataDir, 'notes.json'), config.notes, { rootDir: dataDir });
  let tick = 0;
  const service = new NotesService({
    store,
    config,
    now: () => new Date(Date.UTC(2026, 11, 20, 10, 0, tick++)),
    generateId: sequenceIdGenerator(['n-a1b2c3d4', 'n-b2c3d4e5']),
  });

  const created = await service.add({ title: 'Persisted', body: 'stored on disk' });
  assert.equal((await service.get(created.id)).title, 'Persisted');
});
```

### CLI invocation example

`tests/cli/invocation.test.ts` spawns the real executable, which verifies shebang/entry wiring, stdout/stderr separation and process exit codes:

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

test('version exits 0 and prints the version', () => {
  const result = spawnSync(
    process.execPath,
    [join(repoRoot, 'src', 'cli', 'index.ts'), 'version'],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  assert.equal(result.status, 0);
  assert.match(result.stdout, /\d+\.\d+\.\d+/);
  assert.equal(result.stderr, '');
});
```

In-process contract tests instead call `main()` with a `captureIo()` result and temporary `--data-dir`/`homeDir`/`cwd` values, asserting exit codes and that errors go only to stderr.

## Testing checklist

- [ ] Happy path, boundary values and invalid inputs are covered.
- [ ] Error paths assert both the `AppError` code and relevant message/details; CLI tests assert exit code `2` for usage errors and `1` for other failures.
- [ ] No reliance on wall-clock time, host locale, network or real home directory contents.
- [ ] Temporary directories are removed via `t.after`.
- [ ] `npm test` passes with coverage gates enforced.

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `test runner: invalid coverage config: ...` | `config/coverage.json` is missing, malformed, has an empty/blank `include`, or thresholds outside 0–100 |
| `test runner: no test files found for suites: ...` | The selected suite directory is missing or has no `*.test.ts` files |
| Runner exits `2` | Unknown flag passed to `scripts/test.mjs`; run `node scripts/test.mjs --help` |
| Coverage threshold failure | A file under `src/` lost coverage; add tests or update `config/coverage.json` deliberately |
| Test passes alone but fails in the full run | Shared temp paths or clock/id state; use `mkdtemp`, `createTestService` and injected clocks/ids |
