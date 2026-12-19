import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigError, ERROR_CODES } from '../../src/core/errors.ts';
import { CONFIG_VERSION } from '../../src/core/config.ts';
import {
  loadConfig,
  loadConfigResult,
  loadDefaultConfig,
  loadDefaultConfigResult,
} from '../../src/io/config.ts';
import type { ConfigLoadOptions } from '../../src/io/config.ts';
import { assertRejectsCoded } from '../helpers/index.ts';

async function tempDir(t: { after: (fn: () => Promise<void>) => void }, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeOverride(dir: string, name: string, content: string | unknown): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
  return path;
}

test('bundled defaults load as a deeply frozen snapshot through both APIs', async () => {
  const config = await loadDefaultConfig();
  assert.equal(config.version, CONFIG_VERSION);
  assert.equal(config.storage.fileName, 'notes.json');
  assert.equal(config.storage.directory, '.kkkkmim');
  assert.equal(config.notes.maxTitleLength, 120);
  assert.equal(config.notes.maxTags, 10);
  assert.equal(config.notes.defaultListLimit, 20);
  assert.equal(config.output.dateFormat, 'iso');
  assert.equal(config.output.prettyJson, true);

  for (const section of [config, config.storage, config.notes, config.output]) {
    assert.equal(Object.isFrozen(section), true);
  }

  const direct = await loadConfig();
  assert.deepEqual(direct, config);

  const defaultResult = await loadDefaultConfigResult();
  assert.equal(defaultResult.ok, true);
  if (defaultResult.ok) assert.deepEqual(defaultResult.value, config);

  const configResult = await loadConfigResult();
  assert.equal(configResult.ok, true);
  if (configResult.ok) assert.deepEqual(configResult.value, config);
});

test('partial user override merges over defaults and preserves untouched sections', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-config-merge-');
  const overridePath = await writeOverride(dir, 'user.json', {
    storage: { directory: 'custom-notes' },
    notes: { defaultListLimit: 3, maxTags: 4 },
    output: { prettyJson: false },
  });

  const config = await loadConfig(overridePath);
  assert.equal(config.version, CONFIG_VERSION);
  assert.equal(config.storage.directory, 'custom-notes');
  assert.equal(config.storage.fileName, 'notes.json');
  assert.equal(config.notes.defaultListLimit, 3);
  assert.equal(config.notes.maxTags, 4);
  assert.equal(config.notes.maxTitleLength, 120);
  assert.equal(config.notes.maxListLimit, 200);
  assert.equal(config.output.prettyJson, false);
  assert.equal(config.output.dateFormat, 'iso');
  assert.equal(Object.isFrozen(config.notes), true);
  assert.equal(Object.isFrozen(config.storage), true);
  assert.equal(Object.isFrozen(config.output), true);
});

test('missing, malformed and oversized override files fail with CONFIG_ERROR', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-config-errors-');

  const missing = join(dir, 'missing.json');
  const missingError = await assertRejectsCoded(
    loadConfig(missing),
    ERROR_CODES.CONFIG_ERROR,
    /Unable to read configuration file/,
  );
  assert.ok(missingError instanceof ConfigError);
  assert.match(missingError.message, /ENOENT/);

  const invalidJson = await writeOverride(dir, 'invalid.json', '{ not json');
  await assertRejectsCoded(
    loadConfig(invalidJson),
    ERROR_CODES.CONFIG_ERROR,
    /Configuration file is not valid JSON/,
  );

  const directoryPath = join(dir, 'config-as-directory');
  await mkdir(directoryPath);
  await assertRejectsCoded(
    loadConfig(directoryPath),
    ERROR_CODES.CONFIG_ERROR,
    /Unable to read configuration file/,
  );

  const oversized = await writeOverride(dir, 'oversized.json', {
    notes: { defaultListLimit: 5 },
  });
  const tooLarge = await assertRejectsCoded(
    loadConfig(oversized, { maxBytes: 16 }),
    ERROR_CODES.CONFIG_ERROR,
    /Configuration file is too large/,
  );
  assert.equal(tooLarge.code, ERROR_CODES.CONFIG_ERROR);

  const result = await loadConfigResult(invalidJson);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.error instanceof ConfigError);
    assert.equal(result.error.code, ERROR_CODES.CONFIG_ERROR);
    assert.match(result.error.message, /not valid JSON/);
  }
});

test('schema violations report the failing configuration path', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-config-schema-');
  const cases: Array<{ name: string; content: string | unknown; pattern: RegExp }> = [
    {
      name: 'unknown-key.json',
      content: { notes: { typo: true } },
      pattern: /Invalid configuration at config\.notes: unknown key\(s\): typo/,
    },
    {
      name: 'wrong-version.json',
      content: { version: 2 },
      pattern: /Invalid configuration at config\.version/,
    },
    {
      name: 'range.json',
      content: { notes: { idLength: 2 } },
      pattern: /Invalid configuration at config\.notes\.idLength/,
    },
    {
      name: 'cross-field.json',
      content: { notes: { defaultListLimit: 50, maxListLimit: 10 } },
      pattern: /Invalid configuration/,
    },
    {
      name: 'proto.json',
      content: '{"__proto__":{"polluted":true}}',
      pattern: /Invalid configuration/,
    },
  ];

  for (const entry of cases) {
    const path = await writeOverride(dir, entry.name, entry.content);
    const error = await assertRejectsCoded(loadConfig(path), ERROR_CODES.CONFIG_ERROR, entry.pattern);
    assert.ok(error instanceof ConfigError, entry.name);
  }
});

test('invalid configuration paths and I/O options are rejected before reading files', async (t) => {
  const dir = await tempDir(t, 'kkkkmim-config-paths-');

  await assertRejectsCoded(loadConfig('   '), ERROR_CODES.CONFIG_ERROR, /non-empty string/);
  await assertRejectsCoded(loadConfig('bad\0path.json'), ERROR_CODES.CONFIG_ERROR, /null bytes/);
  await assertRejectsCoded(
    loadConfig(`${join(dir, 'sub')}/`),
    ERROR_CODES.CONFIG_ERROR,
    /must point to a file, not a directory/,
  );

  await assertRejectsCoded(
    loadConfig(undefined, { timeoutMs: 0 }),
    ERROR_CODES.CONFIG_ERROR,
    /Invalid configuration IO options/,
  );
  await assertRejectsCoded(
    loadConfig(undefined, { maxBytes: 0 }),
    ERROR_CODES.CONFIG_ERROR,
    /Invalid configuration IO options/,
  );
  await assertRejectsCoded(
    loadConfig(undefined, { unknownOption: true } as unknown as ConfigLoadOptions),
    ERROR_CODES.CONFIG_ERROR,
    /Invalid configuration IO options/,
  );

  const result = await loadConfigResult(undefined, { maxBytes: 0 });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.error instanceof ConfigError);
    assert.equal(result.error.code, ERROR_CODES.CONFIG_ERROR);
  }
});
