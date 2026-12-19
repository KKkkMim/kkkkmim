import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  COVERAGE_CONFIG_PATH,
  buildNodeTestArgs,
  listSuiteFiles,
  loadCoverageConfig,
  parseRunnerArgs,
} from '../../scripts/test.mjs';

async function tempDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'kkkkmim-runner-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('parseRunnerArgs selects suites, deduplicates and toggles coverage', () => {
  const defaults = parseRunnerArgs([]);
  assert.deepEqual(defaults, {
    help: false,
    suites: ['root', 'unit', 'integration', 'cli'],
    coverage: true,
  });

  const unitOnly = parseRunnerArgs(['--unit', '--no-coverage']);
  assert.deepEqual(unitOnly.suites, ['unit']);
  assert.equal(unitOnly.coverage, false);

  const deduped = parseRunnerArgs(['--unit', '--all', '--cli', '--coverage']);
  assert.deepEqual(deduped.suites, ['root', 'unit', 'integration', 'cli']);
  assert.equal(deduped.coverage, true);

  const help = parseRunnerArgs(['--help']);
  assert.equal(help.help, true);

  assert.throws(() => parseRunnerArgs(['--bogus']), /Unknown option: --bogus/);
});

test('loadCoverageConfig reads the project thresholds and rejects invalid files', async (t) => {
  const config = loadCoverageConfig();
  assert.ok(config.include.length > 0);
  assert.ok(config.include.every((pattern: string) => typeof pattern === 'string'));
  assert.ok(config.exclude.includes('src/cli/index.ts'));
  for (const key of ['lines', 'functions', 'branches'] as const) {
    assert.equal(typeof config.thresholds[key], 'number');
    assert.ok(config.thresholds[key] >= 0 && config.thresholds[key] <= 100);
  }
  assert.equal(loadCoverageConfig(COVERAGE_CONFIG_PATH).version, 1);

  const dir = await tempDir(t);
  const badJson = join(dir, 'bad.json');
  await writeFile(badJson, '{ nope', 'utf8');
  assert.throws(() => loadCoverageConfig(badJson), /not valid JSON/);

  const missing = join(dir, 'missing.json');
  assert.throws(() => loadCoverageConfig(missing), /Unable to read coverage config/);

  const noInclude = join(dir, 'no-include.json');
  await writeFile(noInclude, JSON.stringify({ include: [], thresholds: { lines: 1, functions: 1, branches: 1 } }), 'utf8');
  assert.throws(() => loadCoverageConfig(noInclude), /include must contain at least one/);

  const outOfRange = join(dir, 'out-of-range.json');
  await writeFile(
    outOfRange,
    JSON.stringify({ include: ['src/**'], thresholds: { lines: 101, functions: 1, branches: 1 } }),
    'utf8',
  );
  assert.throws(() => loadCoverageConfig(outOfRange), /thresholds\.lines must be a number between 0 and 100/);

  const badExclude = join(dir, 'bad-exclude.json');
  await writeFile(
    badExclude,
    JSON.stringify({ include: ['src/**'], exclude: [''], thresholds: { lines: 1, functions: 1, branches: 1 } }),
    'utf8',
  );
  assert.throws(() => loadCoverageConfig(badExclude), /exclude must be an array of non-empty strings/);
});

test('listSuiteFiles returns sorted test files for known suites only', () => {
  const unitFiles = listSuiteFiles('unit');
  assert.ok(unitFiles.length > 0);
  assert.ok(unitFiles.every((file: string) => file.startsWith('tests/unit/') && file.endsWith('.test.ts')));
  assert.deepEqual([...unitFiles], [...unitFiles].sort());
  assert.ok(unitFiles.includes('tests/unit/test-runner.test.ts'));

  const integrationFiles = listSuiteFiles('integration');
  assert.ok(integrationFiles.every((file: string) => file.startsWith('tests/integration/')));

  assert.throws(() => listSuiteFiles('unknown'), /Unknown test suite: unknown/);
});

test('buildNodeTestArgs emits coverage flags only when enabled', () => {
  const config = {
    include: ['src/**/*.ts'],
    exclude: ['src/cli/index.ts'],
    thresholds: { lines: 95, functions: 95, branches: 90 },
  };
  const plain = buildNodeTestArgs(['tests/unit/a.test.ts'], false, config);
  assert.deepEqual(plain, ['--test', 'tests/unit/a.test.ts']);

  const covered = buildNodeTestArgs(['tests/unit/a.test.ts', 'tests/cli/b.test.ts'], true, config);
  assert.deepEqual(covered, [
    '--test',
    '--experimental-test-coverage',
    '--test-coverage-include=src/**/*.ts',
    '--test-coverage-exclude=src/cli/index.ts',
    '--test-coverage-lines=95',
    '--test-coverage-functions=95',
    '--test-coverage-branches=90',
    'tests/unit/a.test.ts',
    'tests/cli/b.test.ts',
  ]);

  assert.throws(() => buildNodeTestArgs(['tests/unit/a.test.ts'], true, undefined), /Coverage config is required/);
});
