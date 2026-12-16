import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ValidationError } from '../src/core/errors.ts';
import type { NoteLimits } from '../src/core/note.ts';
import {
  DEFAULT_NOTE_LIMITS,
  createNote,
  createNoteSummary,
  matchesQuery,
  normalizeTag,
  normalizeTags,
  validateNote,
} from '../src/core/note.ts';

const NOW = new Date('2026-12-16T14:06:01.000Z');
const LIMITS: NoteLimits = { ...DEFAULT_NOTE_LIMITS, maxTitleLength: 20, maxBodyLength: 40, maxTagLength: 8, maxTags: 3 };

test('createNote normalizes input and freezes the result', () => {
  const note = createNote(
    { title: '  Hello world  ', body: 'line1\r\nline2\rline3', tags: ['Work', ' work ', 'dev'] },
    { id: 'n-abc12345', now: NOW, limits: LIMITS },
  );
  assert.equal(note.id, 'n-abc12345');
  assert.equal(note.title, 'Hello world');
  assert.equal(note.body, 'line1\nline2\nline3');
  assert.deepEqual([...note.tags], ['work', 'dev']);
  assert.equal(note.createdAt, '2026-12-16T14:06:01.000Z');
  assert.equal(note.updatedAt, note.createdAt);
  assert.equal(Object.isFrozen(note), true);
  assert.equal(Object.isFrozen(note.tags), true);
});

test('createNote generates an id when none is supplied', () => {
  const note = createNote({ title: 'Generated' }, { now: NOW });
  assert.match(note.id, /^n-[a-z0-9]{8}$/);
  assert.equal(note.body, '');
  assert.deepEqual([...note.tags], []);
});

test('createNote rejects invalid titles, bodies and ids', () => {
  assert.throws(() => createNote(null as unknown as { title: string }), /note input must be an object/);
  assert.throws(() => createNote({ title: '   ' }, { now: NOW }), /title must not be empty/);
  assert.throws(() => createNote({ title: 42 as unknown as string }, { now: NOW }), /title must be a string/);
  assert.throws(
    () => createNote({ title: 'Too long title here!!' }, { now: NOW, limits: LIMITS }),
    /title must be at most 20 characters/,
  );
  assert.throws(
    () => createNote({ title: 'ok', body: 'x'.repeat(41) }, { now: NOW, limits: LIMITS }),
    /body must be at most 40 characters/,
  );
  assert.throws(
    () => createNote({ title: 'ok', body: 7 as unknown as string }, { now: NOW }),
    /body must be a string/,
  );
  assert.throws(() => createNote({ title: 'ok' }, { now: NOW, id: 'bad id' }), /note id may only contain/);
  assert.throws(() => createNote({ title: 'ok' }, { now: NOW, id: 'a' }), /note id must be at least 2/);
  assert.throws(
    () => createNote({ title: 'ok' }, { now: new Date('invalid') }),
    /Cannot format an invalid date/,
  );
});

test('normalizeTags validates, deduplicates and enforces tag limits', () => {
  assert.deepEqual(normalizeTags(undefined, LIMITS), []);
  assert.deepEqual(normalizeTags(['Alpha', 'beta', 'ALPHA'], LIMITS), ['alpha', 'beta']);
  assert.equal(normalizeTag('  Docs ', LIMITS), 'docs');
  assert.throws(() => normalizeTags('dev' as unknown as string[], LIMITS), /tags must be an array/);
  assert.throws(() => normalizeTags(['ok', 5], LIMITS), /tags\[1\] must be a string/);
  assert.throws(() => normalizeTags([''], LIMITS), /tags\[0\] must not be empty/);
  assert.throws(() => normalizeTags(['a b'], LIMITS), /must not contain whitespace/);
  assert.throws(() => normalizeTags(['toolongtag'], LIMITS), /at most 8 characters/);
  assert.throws(() => normalizeTags(['a', 'b', 'c', 'd'], LIMITS), /at most 3 tag\(s\)/);
  assert.doesNotThrow(() => normalizeTags(['a', 'A', 'b', 'c'], LIMITS));
  assert.throws(() => normalizeTag('', LIMITS), /tag must not be empty/);
});

test('validateNote accepts created notes and rejects corrupt records', () => {
  const note = createNote({ title: 'Roundtrip', body: 'body', tags: ['tag'] }, { id: 'n-round001', now: NOW, limits: LIMITS });
  const reloaded = validateNote(JSON.parse(JSON.stringify(note)), LIMITS);
  assert.deepEqual(reloaded, note);

  assert.throws(() => validateNote(null, LIMITS), /stored note must be an object/);
  assert.throws(() => validateNote({ ...note, id: '!!' }, LIMITS), /note\.id may only contain/);
  assert.throws(() => validateNote({ ...note, title: '' }, LIMITS), /note\.title must not be empty/);
  assert.throws(() => validateNote({ ...note, body: undefined }, LIMITS), /note\.body must be a string/);
  assert.throws(() => validateNote({ ...note, tags: undefined }, LIMITS), /note\.tags must be an array/);
  assert.throws(() => validateNote({ ...note, createdAt: 'yesterday' }, LIMITS), /note\.createdAt must be an ISO-8601/);
  assert.throws(() => validateNote({ ...note, updatedAt: 123 }, LIMITS), /note\.updatedAt must be an ISO-8601/);
  assert.throws(
    () => validateNote({ ...note, createdAt: '2026-12-16T14:06:01.000Z', updatedAt: '2026-12-15T14:06:01.000Z' }, LIMITS),
    /must not be earlier/,
  );
});

test('createNoteSummary collapses body whitespace and truncates long previews', () => {
  const note = createNote(
    {
      title: 'Summary',
      body: 'first line\n\nsecond   line with quite a lot of additional text that will be truncated',
      tags: ['Dev'],
    },
    { id: 'n-summary01', now: NOW },
  );
  const summary = createNoteSummary(note, 25);
  assert.equal(summary.id, 'n-summary01');
  assert.equal(summary.title, 'Summary');
  assert.deepEqual(summary.tags, ['dev']);
  assert.equal(summary.preview.endsWith('…'), true);
  assert.equal(summary.preview.length, 25);
  assert.equal(summary.preview.startsWith('first line second line'), true);

  const short = createNote({ title: 'Short', body: '  tiny   body  ' }, { now: NOW });
  assert.equal(createNoteSummary(short).preview, 'tiny body');
  const empty = createNote({ title: 'Empty' }, { now: NOW });
  assert.equal(createNoteSummary(empty).preview, '');
});

test('matchesQuery searches title, body and tags case-insensitively', () => {
  const note = createNote(
    { title: 'Release Checklist', body: 'Run the full test suite', tags: ['Engineering'] },
    { id: 'n-search001', now: NOW },
  );
  assert.equal(matchesQuery(note, 'checklist'), true);
  assert.equal(matchesQuery(note, 'FULL TEST'), true);
  assert.equal(matchesQuery(note, 'engineering'), true);
  assert.equal(matchesQuery(note, '  release  '), true);
  assert.equal(matchesQuery(note, 'missing'), false);
  assert.equal(matchesQuery(note, '   '), false);
});
