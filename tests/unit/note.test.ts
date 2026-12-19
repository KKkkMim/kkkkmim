import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NOTE_LIMITS,
  createNote,
  createNoteSummary,
  matchesQuery,
  normalizeNoteInput,
  normalizeTag,
  normalizeTags,
  validateNote,
  validateNoteLimits,
} from '../../src/core/note.ts';
import { makeNote, makeConfig } from '../fixtures.ts';
import { sampleNoteInput } from '../fixtures/sample-notes.ts';
import { expectValidation } from '../helpers/index.ts';

test('validateNoteLimits accepts valid limits and rejects malformed ones', () => {
  assert.deepEqual(validateNoteLimits(DEFAULT_NOTE_LIMITS), DEFAULT_NOTE_LIMITS);
  assert.deepEqual(validateNoteLimits(makeConfig().notes, 'config.notes'), makeConfig().notes);

  assert.throws(() => validateNoteLimits(null), expectValidation(/note limits must be an object/));
  assert.throws(
    () => validateNoteLimits({ ...DEFAULT_NOTE_LIMITS, maxTitleLength: 0 }),
    expectValidation(/maxTitleLength must be between 1 and 1000/),
  );
  assert.throws(
    () => validateNoteLimits({ ...DEFAULT_NOTE_LIMITS, maxBodyLength: 100001 }),
    expectValidation(/maxBodyLength must be between 1 and 100000/),
  );
  assert.throws(
    () => validateNoteLimits({ ...DEFAULT_NOTE_LIMITS, maxTagLength: 101 }),
    expectValidation(/maxTagLength must be between 1 and 100/),
  );
  assert.throws(
    () => validateNoteLimits({ ...DEFAULT_NOTE_LIMITS, maxTags: 101 }),
    expectValidation(/maxTags must be between 0 and 100/),
  );
  assert.throws(
    () => validateNoteLimits({ ...DEFAULT_NOTE_LIMITS, maxTags: 2.5 }),
    expectValidation(/maxTags must be an integer/),
  );
});

test('normalizeTag canonicalizes case and Unicode and rejects whitespace', () => {
  assert.equal(normalizeTag('  Dev  ', DEFAULT_NOTE_LIMITS), 'dev');
  assert.equal(normalizeTag('DEV', DEFAULT_NOTE_LIMITS), 'dev');
  assert.equal(normalizeTag('e\u0301', DEFAULT_NOTE_LIMITS), '\u00e9');

  assert.throws(() => normalizeTag(42, DEFAULT_NOTE_LIMITS), expectValidation(/tag must be a string/));
  assert.throws(() => normalizeTag('   ', DEFAULT_NOTE_LIMITS), expectValidation(/tag must not be empty/));
  assert.throws(
    () => normalizeTag('two words', DEFAULT_NOTE_LIMITS),
    expectValidation(/tag must not contain whitespace/),
  );
  assert.throws(
    () => normalizeTag('x'.repeat(33), DEFAULT_NOTE_LIMITS),
    expectValidation(/tag must be at most 32 characters long/),
  );
});

test('normalizeTags deduplicates canonical spellings and enforces maxTags', () => {
  assert.deepEqual(normalizeTags(undefined, DEFAULT_NOTE_LIMITS), []);
  assert.deepEqual(normalizeTags([' Dev ', 'release', 'DEV'], DEFAULT_NOTE_LIMITS), ['dev', 'release']);
  assert.throws(
    () => normalizeTags('dev', DEFAULT_NOTE_LIMITS),
    expectValidation(/tags must be an array of strings/),
  );
  assert.throws(
    () => normalizeTags(['ok', 'bad tag'], DEFAULT_NOTE_LIMITS),
    expectValidation(/tags\[1\] must not contain whitespace/),
  );
  assert.throws(
    () => normalizeTags(['one', 'two'], { ...DEFAULT_NOTE_LIMITS, maxTags: 1 }),
    expectValidation(/notes can have at most 1 tag\(s\)/),
  );
});

test('normalizeNoteInput trims fields, normalizes line endings and rejects unknown keys', () => {
  const fields = normalizeNoteInput(sampleNoteInput);
  assert.equal(fields.title, 'Ship checklist');
  assert.equal(fields.body, 'Line one\nLine two');
  assert.deepEqual(fields.tags, ['dev', 'release']);

  const minimal = normalizeNoteInput({ title: 'Only title' });
  assert.equal(minimal.body, '');
  assert.deepEqual(minimal.tags, []);

  assert.throws(
    () => normalizeNoteInput(null as unknown as { title: string }),
    expectValidation(/note input must be an object/),
  );
  assert.throws(
    () => normalizeNoteInput({ title: 'x', extra: 1 } as unknown as { title: string }),
    expectValidation(/note input has unknown key\(s\): extra/),
  );
  assert.throws(() => normalizeNoteInput({ title: '   ' }), expectValidation(/title must not be empty/));
  assert.throws(
    () => normalizeNoteInput({ title: 'x'.repeat(121) }),
    expectValidation(/title must be at most 120 characters long/),
  );
  assert.throws(
    () => normalizeNoteInput({ title: 'ok', body: 5 as unknown as string }),
    expectValidation(/body must be a string/),
  );
  assert.throws(
    () => normalizeNoteInput({ title: 'ok', body: 'x'.repeat(5001) }),
    expectValidation(/body must be at most 5000 characters long/),
  );

  const custom = normalizeNoteInput(
    { title: '  short  ', tags: ['a'] },
    { maxTitleLength: 10, maxBodyLength: 10, maxTagLength: 5, maxTags: 3 },
  );
  assert.equal(custom.title, 'short');
  assert.deepEqual(custom.tags, ['a']);
});

test('createNote builds a frozen note with deterministic id and timestamps', () => {
  const now = new Date('2026-12-19T12:00:00.000Z');
  const note = createNote(sampleNoteInput, { id: 'n-abc123', now });
  assert.deepEqual(note, {
    id: 'n-abc123',
    title: 'Ship checklist',
    body: 'Line one\nLine two',
    tags: ['dev', 'release'],
    createdAt: '2026-12-19T12:00:00.000Z',
    updatedAt: '2026-12-19T12:00:00.000Z',
  });
  assert.ok(Object.isFrozen(note));
  assert.ok(Object.isFrozen(note.tags));

  const generated = createNote({ title: 'Generated' });
  assert.match(generated.id, /^n-[a-z0-9]{8}$/);
  assert.equal(Number.isFinite(Date.parse(generated.createdAt)), true);

  assert.throws(
    () => createNote({ title: 'x' }, null as unknown as { id?: string }),
    expectValidation(/note options must be an object/),
  );
  assert.throws(
    () => createNote({ title: 'x' }, { id: '!' }),
    expectValidation(/note id/),
  );
});

test('validateNote accepts valid stored notes and rejects corruption', () => {
  const note = makeNote({
    id: 'n-stored01',
    title: 'Stored',
    body: 'Body',
    tags: ['dev'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  });
  const validated = validateNote({ ...note });
  assert.deepEqual(validated, note);
  assert.ok(Object.isFrozen(validated));
  assert.ok(Object.isFrozen(validated.tags));
  assert.equal(validateNote(createNote({ title: 'Round trip' }, { id: 'n-round001' })).id, 'n-round001');

  assert.throws(() => validateNote(null), expectValidation(/stored note must be an object/));
  assert.throws(
    () => validateNote({ ...note, extra: true }),
    expectValidation(/stored note has unknown key\(s\): extra/),
  );
  assert.throws(
    () => validateNote({ ...note, id: '!' }),
    expectValidation(/note\.id/),
  );
  assert.throws(
    () => validateNote({ ...note, title: '   ' }),
    expectValidation(/note\.title must not be empty/),
  );
  assert.throws(
    () => validateNote({ ...note, body: 5 }),
    expectValidation(/note\.body must be a string/),
  );
  const { tags: _tags, ...withoutTags } = note;
  assert.throws(
    () => validateNote(withoutTags),
    expectValidation(/note\.tags must be an array/),
  );
  assert.throws(
    () => validateNote({ ...note, tags: 'dev' }),
    expectValidation(/tags must be an array of strings/),
  );
  assert.throws(
    () => validateNote({ ...note, createdAt: '2026-01-01' }),
    expectValidation(/note\.createdAt must be an ISO-8601 UTC timestamp/),
  );
  assert.throws(
    () => validateNote({ ...note, updatedAt: '2025-12-31T00:00:00.000Z' }),
    expectValidation(/note\.updatedAt must not be earlier than note\.createdAt/),
  );
});

test('validateNote normalizes CRLF bodies and keeps equal timestamps', () => {
  const stored = validateNote({
    id: 'n-crlf0001',
    title: 'CRLF',
    body: 'one\r\ntwo\rthree',
    tags: ['Dev', 'dev'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(stored.body, 'one\ntwo\nthree');
  assert.deepEqual(stored.tags, ['dev']);
  assert.equal(stored.updatedAt, stored.createdAt);
});

test('createNoteSummary builds previews and validates its inputs', () => {
  const note = makeNote({
    title: 'Title',
    body: '  hello   world  ',
    tags: ['dev'],
  });
  assert.deepEqual(createNoteSummary(note), {
    id: note.id,
    title: 'Title',
    tags: ['dev'],
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    preview: 'hello world',
  });

  const long = makeNote({ body: 'abcdefghijklmno' });
  assert.equal(createNoteSummary(long, 10).preview, 'abcdefghi\u2026');
  assert.equal(createNoteSummary(long, 15).preview, 'abcdefghijklmno');
  assert.equal(createNoteSummary(makeNote({ body: '   ' })).preview, '');

  assert.throws(
    () => createNoteSummary(null as unknown as ReturnType<typeof makeNote>),
    expectValidation(/note must be an object/),
  );
  assert.throws(
    () => createNoteSummary(long, 0),
    expectValidation(/preview length must be between 1 and/),
  );
  assert.throws(
    () => createNoteSummary(long, 2.5),
    expectValidation(/preview length must be an integer/),
  );
  assert.throws(
    () => createNoteSummary({ ...long, body: undefined } as unknown as ReturnType<typeof makeNote>),
    expectValidation(/note\.body must be a string/),
  );
});

test('matchesQuery searches title, body and tags case-insensitively with Unicode folding', () => {
  const note = makeNote({
    title: 'Caf\u00e9 Notes',
    body: 'Deploy checklist\r\nfor release',
    tags: ['dev', 'Ops'],
  });
  assert.equal(matchesQuery(note, 'caf\u00e9'), true);
  assert.equal(matchesQuery(note, 'cafe\u0301'), true);
  assert.equal(matchesQuery(note, 'CAF\u00c9'), true);
  assert.equal(matchesQuery(note, '  checklist  '), true);
  assert.equal(matchesQuery(note, 'ops'), true);
  assert.equal(matchesQuery(note, 'missing'), false);
  assert.equal(matchesQuery(note, '   '), false);
  assert.equal(matchesQuery(note, ''), false);
  assert.equal(matchesQuery(note, 42 as unknown as string), false);
  assert.throws(
    () => matchesQuery(null as unknown as ReturnType<typeof makeNote>, 'x'),
    expectValidation(/note must be an object/),
  );
});
