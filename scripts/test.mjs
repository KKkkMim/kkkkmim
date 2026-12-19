#!/usr/bin/env node
/**
 * Unified test runner for the kkkkmim test suites.
 *
 * Runs `node --test` over the selected suite directories and, unless disabled,
 * enforces the source coverage thresholds declared in `config/coverage.json`.
 * The script is dependency-free and works on Windows, macOS and Linux.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const COVERAGE_CONFIG_PATH = join(ROOT_DIR, 'config', 'coverage.json');

export const SUITES = Object.freeze({
  root: Object.freeze({ directory: 'tests', label: 'root' }),
  unit: Object.freeze({ directory: 'tests/unit', label: 'unit' }),
  integration: Object.freeze({ directory: 'tests/integration', label: 'integration' }),
  cli: Object.freeze({ directory: 'tests/cli', label: 'cli' }),
});

const ALL_SUITES = Object.freeze(Object.keys(SUITES));

export const USAGE = `Usage: node scripts/test.mjs [options]

Options:
  --all             Run every suite (default): root, unit, integration, cli
  --root            Run tests/*.test.ts
  --unit            Run tests/unit/*.test.ts
  --integration     Run tests/integration/*.test.ts
  --cli             Run tests/cli/*.test.ts
  --coverage        Enforce coverage thresholds from config/coverage.json (default)
  --no-coverage     Run tests without the coverage gate
  -h, --help        Show this help
`;

const SUITE_FLAGS = Object.freeze({
  '--root': 'root',
  '--unit': 'unit',
  '--integration': 'integration',
  '--cli': 'cli',
});

/**
 * Parse runner flags. Throws an `Error` with a user-facing message for unknown
 * options so `main` can report usage problems with exit code 2.
 */
export function parseRunnerArgs(argv) {
  const selected = [];
  let coverage;
  let help = false;
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--all') {
      selected.push(...ALL_SUITES);
      continue;
    }
    if (arg === '--coverage') {
      coverage = true;
      continue;
    }
    if (arg === '--no-coverage') {
      coverage = false;
      continue;
    }
    const suite = SUITE_FLAGS[arg];
    if (suite !== undefined) {
      selected.push(suite);
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }
  return {
    help,
    suites: selected.length > 0 ? ALL_SUITES.filter((suite) => selected.includes(suite)) : [...ALL_SUITES],
    coverage: coverage ?? true,
  };
}

/** List `*.test.ts` files for one suite, relative to `rootDir`, sorted. */
export function listSuiteFiles(suiteKey, rootDir = ROOT_DIR) {
  const suite = SUITES[suiteKey];
  if (suite === undefined) throw new Error(`Unknown test suite: ${suiteKey}`);
  const directory = join(rootDir, suite.directory);
  if (!existsSync(directory) || !statSync(directory).isDirectory()) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.test.ts'))
    .map((entry) => relative(rootDir, join(directory, entry.name)).split('\\').join('/'))
    .sort();
}

function requirePercentage(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`${label} must be a number between 0 and 100`);
  }
  return value;
}

function requirePatternList(value, label) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item.trim() === '')) {
    throw new Error(`${label} must be an array of non-empty strings`);
  }
  return value.map((item) => item.trim());
}

/** Load and validate `config/coverage.json`. */
export function loadCoverageConfig(configPath = COVERAGE_CONFIG_PATH) {
  let raw;
  try {
    raw = readFileSync(configPath, 'utf8');
  } catch (error) {
    throw new Error(`Unable to read coverage config at ${configPath}: ${error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Coverage config at ${configPath} is not valid JSON: ${error.message}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Coverage config must be a JSON object');
  }
  const include = requirePatternList(parsed.include, 'include');
  if (include.length === 0) throw new Error('include must contain at least one glob pattern');
  const exclude = parsed.exclude === undefined ? [] : requirePatternList(parsed.exclude, 'exclude');
  const thresholds = parsed.thresholds;
  if (thresholds === null || typeof thresholds !== 'object' || Array.isArray(thresholds)) {
    throw new Error('thresholds must be an object with lines, functions and branches');
  }
  return {
    version: parsed.version ?? 1,
    include,
    exclude,
    thresholds: {
      lines: requirePercentage(thresholds.lines, 'thresholds.lines'),
      functions: requirePercentage(thresholds.functions, 'thresholds.functions'),
      branches: requirePercentage(thresholds.branches, 'thresholds.branches'),
    },
  };
}

/** Build the `node` CLI arguments for a test run. */
export function buildNodeTestArgs(files, coverage, coverageConfig) {
  const args = ['--test'];
  if (coverage) {
    if (coverageConfig === undefined) throw new Error('Coverage config is required when coverage is enabled');
    args.push('--experimental-test-coverage');
    for (const pattern of coverageConfig.include) args.push(`--test-coverage-include=${pattern}`);
    for (const pattern of coverageConfig.exclude) args.push(`--test-coverage-exclude=${pattern}`);
    args.push(`--test-coverage-lines=${coverageConfig.thresholds.lines}`);
    args.push(`--test-coverage-functions=${coverageConfig.thresholds.functions}`);
    args.push(`--test-coverage-branches=${coverageConfig.thresholds.branches}`);
  }
  args.push(...files);
  return args;
}

function runNode(args) {
  return new Promise((resolveExit) => {
    const child = spawn(process.execPath, args, {
      cwd: ROOT_DIR,
      env: process.env,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.on('error', (error) => {
      console.error(`test runner: failed to start node: ${error.message}`);
      resolveExit(1);
    });
    child.on('close', (code, signal) => {
      if (signal !== null) {
        console.error(`test runner: node terminated by signal ${signal}`);
        resolveExit(1);
        return;
      }
      resolveExit(code ?? 1);
    });
  });
}

export async function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseRunnerArgs(argv);
  } catch (error) {
    console.error(`test runner: ${error.message}`);
    console.error(USAGE);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  const files = options.suites.flatMap((suite) => listSuiteFiles(suite));
  if (files.length === 0) {
    console.error(`test runner: no test files found for suites: ${options.suites.join(', ')}`);
    return 1;
  }

  let coverageConfig;
  if (options.coverage) {
    try {
      coverageConfig = loadCoverageConfig();
    } catch (error) {
      console.error(`test runner: invalid coverage config: ${error.message}`);
      return 1;
    }
  }

  const args = buildNodeTestArgs(files, options.coverage, coverageConfig);
  const labels = options.suites.map((suite) => SUITES[suite].label).join(', ');
  for (const suite of options.suites) {
    const suiteFiles = listSuiteFiles(suite);
    console.log(`  ${SUITES[suite].label.padEnd(11)} ${suiteFiles.length} file(s)`);
  }
  const gate = coverageConfig === undefined
    ? 'coverage gate disabled'
    : `coverage gates: lines >= ${coverageConfig.thresholds.lines}%, functions >= ${coverageConfig.thresholds.functions}%, branches >= ${coverageConfig.thresholds.branches}%`;
  console.log(`Running ${files.length} test file(s) [${labels}] (${gate})`);
  return runNode(args);
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(`test runner: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
