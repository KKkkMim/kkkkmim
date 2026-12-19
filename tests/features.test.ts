import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundError, ValidationError } from '../src/core/errors.ts';
import { DEFAULT_NOTE_LIMITS } from '../src/core/models/note.ts';
import type { Note } from '../src/core/models/note.ts';
import { NotesService } from '../src/core/notes-service.ts';
import {
  addTagsToNotes,
  collectTagStats,
  filterNotes,
  filterNotesByTags,
  normalizeFilterCriteria,
  normalizeTagFilters,
  removeNotesByIds,
  removeTagsFromNotes,
  requireBatchTags,
  requireBatchTargets,
  sortNotes,
} from '../src/core/features/index.ts';
import { matchesQuery, normalizeTag, normalizeTags } from '../src/core/note.ts';
import {
  canonicalText,
  compareStrings,
  normalizeForSearch,
  normalizeTagText,
} from '../src/utils/text.ts';
import { MemoryStore, makeConfig } from './fixtures.ts';

const BASE = '2026-01-01T00:00:00.000Z';

function note(overrides: Partial<Note> & { id: string }): Note {
  return {
    title: 'Note',
    body: '',
    tags: [],
    createdAt: BASE,
    updatedAt: BASE,
    ...overrides,
  };
}

function ids(items: ReadonlyArray<{ id: string }>): string[] {
  return items.map((item) => item.id);
}

function makeService(initial: Note[], now = new Date('2026-02-01T00:00:00.000Z')) {
  const store = new MemoryStore(initial);
  const config = makeConfig();
  const service = new NotesService({
    store,
    config,
    now: () => now,
    generateId: () => 'n-gen00001',
  });
  return { store, service, config, now };
}

test('text helpers normalize unicode and order deterministically', () => {
  assert.equal(normalizeForSearch('  Café '), '  café ');
  assert.equal(normalizeForSearch('CAFE\u0301'), normalizeForSearch('café'));
  assert.equal(normalizeTagText('  ÉCOLE '), 'école');
  assert.equal(normalizeTagText('e\u0301cole'), 'école');
  assert.equal(canonicalText('e\u0301cole'), 'école');
  assert.equal(compareStrings('alpha', 'beta'), -1);
  assert.equal(compareStrings('beta', 'alpha'), 1);
  assert.equal(compareStrings('same', 'same'), 0);
  assert.equal(['beta', 'Alpha', 'alpha'].sort((a, b) => compareStrings(a.toLowerCase(), b.toLowerCase())).join(','), 'Alpha,alpha,beta');
});

test('normalizeTagFilters deduplicates, sorts and handles unicode and empty sets', () => {
  assert.deepEqual(normalizeTagFilters(undefined), []);
  assert.deepEqual(normalizeTagFilters([]), []);
  assert.deepEqual(normalizeTagFilters(' Work '), ['work']);
  assert.deepEqual(normalizeTagFilters(['Beta', 'alpha', 'ALPHA', 'beta']), ['alpha', 'beta']);
  assert.deepEqual(normalizeTagFilters(['É', 'e\u0301']), ['é']);
  assert.deepEqual(normalizeTagFilters(['ops', 'dev', 'ops']), ['dev', 'ops']);

  assert.throws(() => normalizeTagFilters(42), /tag filter must be a string or an array of strings/);
  assert.throws(() => normalizeTagFilters(null), /tag filter must be a string or an array of strings/);
  assert.throws(() => normalizeTagFilters(['ok', 5]), /tag filter\[1\] must be a string/);
  assert.throws(() => normalizeTagFilters(['']), /tag filter\[0\] must not be empty/);
  assert.throws(() => normalizeTagFilters(['a b']), /tag filter\[0\] must not contain whitespace/);
  assert.throws(
    () => normalizeTagFilters(Array.from({ length: 51 }, (_, index) => `tag${index}`)),
    /tag filter accepts at most 50 tags/,
  );
});

test('note tag normalization folds canonically equivalent unicode spellings', () => {
  assert.equal(normalizeTag('  ÉCOLE ', DEFAULT_NOTE_LIMITS), 'école');
  assert.deepEqual(normalizeTags(['Café', 'cafe\u0301', 'CAFÉ'], DEFAULT_NOTE_LIMITS), ['café']);
});

test('filterNotesByTags supports any/all modes, unicode and explicit empty sets', () => {
  const notes = [
    note({ id: 'n-a1111111', tags: ['work', 'dev'] }),
    note({ id: 'n-b2222222', tags: ['work'] }),
    note({ id: 'n-c3333333', tags: ['ops'] }),
    note({ id: 'n-d4444444', tags: [] }),
    note({ id: 'n-e5555555', tags: ['é'] }),
  ];

  // Empty filter sets match nothing, never everything.
  assert.deepEqual(filterNotesByTags(notes, undefined), []);
  assert.deepEqual(filterNotesByTags(notes, []), []);

  assert.deepEqual(ids(filterNotesByTags(notes, 'work')), ['n-a1111111', 'n-b2222222']);
  assert.deepEqual(ids(filterNotesByTags(notes, ['dev', 'ops'])), ['n-a1111111', 'n-c3333333']);
  assert.deepEqual(ids(filterNotesByTags(notes, ['work', 'dev'], { mode: 'all' })), ['n-a1111111']);
  assert.deepEqual(ids(filterNotesByTags(notes, ['work', 'ops'], { mode: 'all' })), []);

  // Filters are normalized (case and unicode form).
  assert.deepEqual(ids(filterNotesByTags(notes, 'WORK')), ['n-a1111111', 'n-b2222222']);
  assert.deepEqual(ids(filterNotesByTags(notes, 'É')), ['n-e5555555']);
  assert.deepEqual(ids(filterNotesByTags(notes, ['e\u0301'])), ['n-e5555555']);
  assert.deepEqual(ids(filterNotesByTags(notes, ['Work', 'work'])), ['n-a1111111', 'n-b2222222']);

  assert.throws(
    () => filterNotesByTags(notes, 'work', { mode: 'some' as never }),
    /tag mode must be one of: any, all/,
  );
  assert.throws(
    () => filterNotesByTags(notes, 'work', { bogus: true } as never),
    /tag filter options has unknown key\(s\): bogus/,
  );
  assert.throws(() => filterNotesByTags(null as never, 'work'), /notes must be an array/);
});

test('collectTagStats aggregates counts with deterministic ordering and filters', () => {
  const notes = [
    note({ id: 'n-a1111111', tags: ['work', 'dev'] }),
    note({ id: 'n-b2222222', tags: ['work', 'ops'] }),
    note({ id: 'n-c3333333', tags: ['work', 'WORK'] }),
    note({ id: 'n-d4444444', tags: ['dev'] }),
    note({ id: 'n-e5555555', tags: ['É'] }),
    note({ id: 'n-f6666666', tags: ['e\u0301'] }),
    note({ id: 'n-g7777777', tags: ['  ', 'work'] }),
  ];

  // work: 4 (counted once per note), dev: 2, é: 2 (unicode folded), ops: 1.
  assert.deepEqual(
    collectTagStats(notes).map((stat) => [stat.tag, stat.count]),
    [
      ['work', 4],
      ['dev', 2],
      ['é', 2],
      ['ops', 1],
    ],
  );
  assert.deepEqual(collectTagStats([]), []);
  assert.deepEqual(
    collectTagStats([note({ id: 'n-h8888888', tags: [] })]),
    [],
  );
  assert.deepEqual(collectTagStats(notes, { minCount: 2 }).map((stat) => stat.tag), ['work', 'dev', 'é']);
  assert.deepEqual(collectTagStats(notes, { limit: 2 }).map((stat) => stat.tag), ['work', 'dev']);
  assert.deepEqual(collectTagStats(notes, { minCount: 3 }).map((stat) => stat.tag), ['work']);
  assert.deepEqual(collectTagStats(notes, { minCount: 5 }), []);

  assert.throws(() => collectTagStats(notes, { minCount: 0 }), /minCount must be between 1 and 1000/);
  assert.throws(() => collectTagStats(notes, { limit: 1.5 }), /tag stats limit must be an integer/);
  assert.throws(
    () => collectTagStats(notes, { bogus: true } as never),
    /tag stats options has unknown key\(s\): bogus/,
  );
});

test('normalizeFilterCriteria validates criteria and rejects empty requests', () => {
  assert.throws(() => normalizeFilterCriteria({}), /filter criteria requires a query or at least one tag/);
  assert.throws(
    () => normalizeFilterCriteria({ query: '   ' }),
    /filter criteria requires a query or at least one tag/,
  );
  assert.throws(() => normalizeFilterCriteria(null as never), /filter criteria must be an object/);
  assert.throws(() => normalizeFilterCriteria({ query: 42 }), /search query must be a string/);
  assert.throws(
    () => normalizeFilterCriteria({ query: 'x'.repeat(201) }),
    /search query must be at most 200 characters long/,
  );
  assert.throws(() => normalizeFilterCriteria({ tags: '' }), /tag filter must not be empty/);
  assert.throws(
    () => normalizeFilterCriteria({ tags: ['work'], tagMode: 'none' }),
    /tag mode must be one of: any, all/,
  );
  assert.throws(
    () => normalizeFilterCriteria({ tags: ['work'], sort: 'random' }),
    /sort order must be one of: recency, title, id/,
  );
  assert.throws(
    () => normalizeFilterCriteria({ tags: ['work'], extra: 1 }),
    /filter criteria has unknown key\(s\): extra/,
  );

  const normalized = normalizeFilterCriteria({ query: '  Release ', tags: ['Ops', 'ops'] });
  assert.equal(normalized.query, 'Release');
  assert.deepEqual([...normalized.tags], ['ops']);
  assert.equal(normalized.tagMode, 'any');
  assert.equal(normalized.sort, 'recency');
});

test('filterNotes and sortNotes apply deterministic ordering with unicode matching', () => {
  const notes = [
    note({ id: 'n-c3333333', title: 'beta', body: 'ship notes', tags: ['work'], updatedAt: '2026-01-03T00:00:00.000Z' }),
    note({ id: 'n-a1111111', title: 'Alpha', body: 'draft', tags: ['work', 'dev'], updatedAt: '2026-01-03T00:00:00.000Z' }),
    note({ id: 'n-b2222222', title: 'Alpha', body: 'notes', tags: ['ops'], updatedAt: '2026-01-02T00:00:00.000Z' }),
    note({ id: 'n-d4444444', title: 'Café', body: 'ÉCOLE notes', tags: ['ops'], updatedAt: '2026-01-01T00:00:00.000Z' }),
  ];

  // Recency: updatedAt desc, then createdAt desc, then id ascending.
  assert.deepEqual(ids(sortNotes(notes)), ['n-a1111111', 'n-c3333333', 'n-b2222222', 'n-d4444444']);
  assert.deepEqual(ids(sortNotes(notes, 'id')), ['n-a1111111', 'n-b2222222', 'n-c3333333', 'n-d4444444']);
  // Title: case-insensitive code unit order; equal titles fall back to recency.
  assert.deepEqual(ids(sortNotes(notes, 'title')), ['n-a1111111', 'n-b2222222', 'n-c3333333', 'n-d4444444']);

  const snapshot = ids(notes);
  filterNotes(notes, { query: 'notes' });
  assert.deepEqual(ids(notes), snapshot, 'input notes must not be mutated');

  assert.deepEqual(ids(filterNotes(notes, { query: 'notes' })), ['n-c3333333', 'n-b2222222', 'n-d4444444']);
  assert.deepEqual(ids(filterNotes(notes, { tags: 'ops' })), ['n-b2222222', 'n-d4444444']);
  assert.deepEqual(filterNotes(notes, { tags: ['work', 'ops'], tagMode: 'all' }), []);
  assert.deepEqual(
    ids(filterNotes(notes, { query: 'notes', tags: ['ops'] })),
    ['n-b2222222', 'n-d4444444'],
  );
  assert.deepEqual(
    ids(filterNotes(notes, { query: 'notes', tags: ['work'], tagMode: 'any', sort: 'title' })),
    ['n-c3333333'],
  );
  // An empty tag list is ignored when a query is present.
  assert.deepEqual(
    ids(filterNotes(notes, { query: 'notes', tags: [], sort: 'id' })),
    ['n-b2222222', 'n-c3333333', 'n-d4444444'],
  );

  // Unicode-normalized matching (case and NFC/NFD equivalence).
  assert.deepEqual(ids(filterNotes(notes, { query: 'CAFÉ' })), ['n-d4444444']);
  assert.deepEqual(ids(filterNotes(notes, { query: 'cafe\u0301' })), ['n-d4444444']);
  assert.deepEqual(ids(filterNotes(notes, { query: 'école' })), ['n-d4444444']);

  assert.throws(() => filterNotes(notes, {}), /filter criteria requires a query or at least one tag/);
  assert.throws(() => sortNotes(notes, 'random' as never), /sort order must be one of: recency, title, id/);
  assert.throws(
    () => filterNotes(notes, { query: 'notes' }, { bogus: true } as never),
    /filter notes options has unknown key\(s\): bogus/,
  );
});

test('matchesQuery normalizes unicode on both sides', () => {
  const entry = note({ id: 'n-u1111111', title: 'Café notes', body: 'ÉCOLE', tags: ['über'] });
  assert.equal(matchesQuery(entry, 'CAFE\u0301'), true);
  assert.equal(matchesQuery(entry, 'cafe\u0301'), true);
  assert.equal(matchesQuery(entry, 'école'), true);
  assert.equal(matchesQuery(entry, 'ÜBER'), true);
  assert.equal(matchesQuery(entry, '   '), false);
});

test('removeNotesByIds handles empty, duplicate, missing and ambiguous targets', () => {
  const notes = [
    note({ id: 'n-aaa11111', title: 'A' }),
    note({ id: 'n-bbb22222', title: 'B' }),
    note({ id: 'n-ccc33333', title: 'C' }),
  ];

  const noop = removeNotesByIds(notes, []);
  assert.deepEqual(noop.removed, []);
  assert.deepEqual(noop.skipped, []);
  assert.deepEqual(ids(noop.notes), ['n-aaa11111', 'n-bbb22222', 'n-ccc33333']);
  assert.notEqual(noop.notes, notes);
  assert.equal(notes.length, 3);

  // A full id plus its unique prefix plus a repeated id remove the note once.
  const deduped = removeNotesByIds(notes, ['n-aaa11111', 'n-aaa', 'n-aaa11111']);
  assert.deepEqual(ids(deduped.removed), ['n-aaa11111']);
  assert.deepEqual(ids(deduped.notes), ['n-bbb22222', 'n-ccc33333']);
  assert.equal(notes.length, 3, 'input notes must not be mutated');

  // Strict mode fails the whole batch and returns no partial result.
  assert.throws(
    () => removeNotesByIds(notes, ['n-aaa11111', 'n-missing1']),
    (error: unknown) => error instanceof NotFoundError && /No note matches "n-missing1"/.test(error.message),
  );

  const bestEffort = removeNotesByIds(notes, ['n-aaa11111', 'n-missing1', 'n-ccc'], {
    mode: 'best-effort',
  });
  assert.deepEqual(ids(bestEffort.removed), ['n-aaa11111', 'n-ccc33333']);
  assert.deepEqual(bestEffort.skipped, ['n-missing1']);
  assert.deepEqual(ids(bestEffort.notes), ['n-bbb22222']);

  // Ambiguous prefixes fail in both modes.
  assert.throws(
    () => removeNotesByIds(notes, ['n-'], { mode: 'best-effort' }),
    (error: unknown) => error instanceof ValidationError && /ambiguous/.test(error.message),
  );

  assert.throws(() => removeNotesByIds(notes, 'n-aaa11111' as never), /batch targets must be an array of strings/);
  assert.throws(() => removeNotesByIds(notes, ['n-aaa11111', '']), /batch targets\[1\] must not be empty/);
  assert.throws(
    () => removeNotesByIds(notes, Array.from({ length: 501 }, (_, index) => `n-${index}`)),
    /batch targets accepts at most 500 entries/,
  );
  assert.throws(
    () => removeNotesByIds(notes, ['n-aaa11111'], { mode: 'sometimes' } as never),
    /batch mode must be one of: strict, best-effort/,
  );
  assert.throws(
    () => removeNotesByIds(notes, ['n-aaa11111'], { bogus: true } as never),
    /batch options has unknown key\(s\): bogus/,
  );
});

test('requireBatchTargets and requireBatchTags validate and canonicalize input', () => {
  assert.deepEqual(requireBatchTargets([' n-aaa11111 ']), ['n-aaa11111']);
  assert.deepEqual(requireBatchTargets([]), []);
  assert.throws(() => requireBatchTargets('n-aaa11111' as never), /batch targets must be an array of strings/);
  assert.throws(() => requireBatchTargets([42] as never), /batch targets\[0\] must be a string/);

  assert.deepEqual(requireBatchTags('Work'), ['work']);
  assert.deepEqual(requireBatchTags(['B', 'a', 'A', 'b']), ['a', 'b']);
  assert.deepEqual(requireBatchTags(['É', 'e\u0301']), ['é']);
  assert.throws(
    () => requireBatchTags(['a', 'b'], { ...DEFAULT_NOTE_LIMITS, maxTags: 1 }),
    /batch operation accepts at most 1 unique tag\(s\)/,
  );
  assert.throws(() => requireBatchTags(null), /tag must be a string or an array of strings/);
  assert.throws(() => requireBatchTags([5]), /tag\[0\] must be a string/);
});

test('addTagsToNotes and removeTagsFromNotes apply deterministic, idempotent updates', () => {
  const NOW = new Date('2026-02-01T00:00:00.000Z');
  const NOW_ISO = '2026-02-01T00:00:00.000Z';
  const notes = [
    note({ id: 'n-aaa11111', tags: ['work'], updatedAt: '2026-01-05T00:00:00.000Z' }),
    note({ id: 'n-bbb22222', tags: ['ops'], updatedAt: '2026-01-05T00:00:00.000Z' }),
    note({ id: 'n-ccc33333', tags: ['é'], updatedAt: '2026-01-05T00:00:00.000Z' }),
  ];

  const added = addTagsToNotes(notes, ['n-aaa11111', 'n-bbb22222'], ['Docs', 'api', 'docs'], {
    now: NOW,
  });
  assert.deepEqual(ids(added.updated), ['n-aaa11111', 'n-bbb22222']);
  assert.deepEqual(added.updated[0].tags, ['work', 'api', 'docs']);
  assert.deepEqual(added.updated[1].tags, ['ops', 'api', 'docs']);
  assert.equal(added.updated[0].updatedAt, NOW_ISO);
  assert.deepEqual(added.unchanged, []);
  assert.deepEqual(ids(added.notes), ['n-aaa11111', 'n-bbb22222', 'n-ccc33333']);
  assert.equal(added.notes[0], added.updated[0]);
  assert.equal(added.notes[2], notes[2]);
  assert.equal(notes[0].tags.length, 1, 'input notes must not be mutated');

  // Already present tags (case-insensitive) are a no-op and keep updatedAt.
  const sameAgain = addTagsToNotes(added.notes, ['n-aaa11111'], 'WORK', { now: NOW });
  assert.deepEqual(sameAgain.updated, []);
  assert.deepEqual(sameAgain.unchanged, ['n-aaa11111']);
  assert.equal(sameAgain.notes[0], added.notes[0]);

  // Empty tag sets and empty target lists are explicit no-ops.
  const noTags = addTagsToNotes(notes, ['n-aaa11111'], [], { now: NOW });
  assert.deepEqual(noTags.updated, []);
  assert.deepEqual(noTags.unchanged, []);
  assert.deepEqual(ids(noTags.notes), ['n-aaa11111', 'n-bbb22222', 'n-ccc33333']);
  assert.equal(noTags.notes[0], notes[0]);
  const noTargets = addTagsToNotes(notes, [], 'docs', { now: NOW });
  assert.deepEqual(noTargets.updated, []);
  assert.equal(noTargets.notes[0], notes[0]);

  // Missing targets: strict throws, best-effort skips and reports.
  assert.throws(
    () => addTagsToNotes(notes, ['n-aaa11111', 'n-missing1'], 'docs', { now: NOW }),
    (error: unknown) => error instanceof NotFoundError,
  );
  const missingBest = addTagsToNotes(notes, ['n-aaa11111', 'n-missing1'], 'docs', {
    now: NOW,
    mode: 'best-effort',
  });
  assert.deepEqual(missingBest.skipped, ['n-missing1']);
  assert.deepEqual(ids(missingBest.updated), ['n-aaa11111']);

  // Unicode tags fold: adding the NFD form after the NFC form is a no-op.
  const unicodeAdded = addTagsToNotes(notes, ['n-aaa11111'], 'ÉCOLE', { now: NOW });
  assert.deepEqual(unicodeAdded.updated[0].tags, ['work', 'école']);
  const unicodeSame = addTagsToNotes(unicodeAdded.notes, ['n-aaa11111'], 'e\u0301cole', { now: NOW });
  assert.deepEqual(unicodeSame.updated, []);
  assert.deepEqual(unicodeSame.unchanged, ['n-aaa11111']);

  // Removing tags is case/unicode-insensitive and idempotent.
  const removed = removeTagsFromNotes(added.notes, ['n-aaa11111'], ['DOCS', 'missing'], { now: NOW });
  assert.deepEqual(removed.updated[0].tags, ['work', 'api']);
  const removeNoop = removeTagsFromNotes(added.notes, ['n-aaa11111'], 'missing', { now: NOW });
  assert.deepEqual(removeNoop.updated, []);
  assert.deepEqual(removeNoop.unchanged, ['n-aaa11111']);
  const removedUnicode = removeTagsFromNotes(notes, ['n-ccc33333'], ['e\u0301'], { now: NOW });
  assert.deepEqual(removedUnicode.updated[0].tags, []);

  // A clock that moved backwards never regresses updatedAt.
  const backwardClock = addTagsToNotes(notes, ['n-aaa11111'], 'docs', {
    now: new Date('2025-01-01T00:00:00.000Z'),
  });
  assert.equal(backwardClock.updated[0].updatedAt, '2026-01-05T00:00:00.000Z');

  // Exceeding maxTags fails loudly instead of truncating.
  assert.throws(
    () =>
      addTagsToNotes(notes, ['n-aaa11111'], ['api', 'docs'], {
        now: NOW,
        limits: { ...DEFAULT_NOTE_LIMITS, maxTags: 2 },
      }),
    /would have 3 tag\(s\), exceeding the limit of 2/,
  );

  assert.throws(
    () => addTagsToNotes(notes, ['n-aaa11111'], 'docs', { now: new Date('invalid') }),
    /batch timestamp must be a valid Date/,
  );
  assert.throws(
    () => addTagsToNotes(notes, ['n-aaa11111'], 42 as never, { now: NOW }),
    /tag must be a string or an array of strings/,
  );
  assert.throws(
    () => addTagsToNotes(notes, ['n-aaa11111'], 'docs', { now: NOW, bogus: true } as never),
    /batch tag options has unknown key\(s\): bogus/,
  );
});

test('NotesService supports tag-aware search, filtering and tag statistics', async () => {
  const notes = [
    note({ id: 'n-aaa11111', title: 'Alpha release', body: 'ship it', tags: ['work', 'dev'], updatedAt: '2026-01-03T00:00:00.000Z' }),
    note({ id: 'n-bbb22222', title: 'Beta release', body: 'later', tags: ['work'], updatedAt: '2026-01-02T00:00:00.000Z' }),
    note({ id: 'n-ccc33333', title: 'Café notes', body: 'ÉCOLE', tags: ['ops'], updatedAt: '2026-01-01T00:00:00.000Z' }),
  ];
  const { service } = makeService(notes);

  assert.deepEqual(ids(await service.search('release')), ['n-aaa11111', 'n-bbb22222']);
  assert.deepEqual(ids(await service.search('release', { tag: 'dev' })), ['n-aaa11111']);
  assert.deepEqual(
    ids(await service.search('release', { tags: ['dev', 'missing'], tagMode: 'any' })),
    ['n-aaa11111'],
  );
  assert.deepEqual(
    ids(await service.search('release', { tags: ['work', 'dev'], tagMode: 'all' })),
    ['n-aaa11111'],
  );
  assert.deepEqual(ids(await service.search('release', { sort: 'title' })), ['n-aaa11111', 'n-bbb22222']);
  assert.deepEqual(ids(await service.search('release', { limit: 1 })), ['n-aaa11111']);
  assert.deepEqual(ids(await service.search('release', { tags: [] })), ['n-aaa11111', 'n-bbb22222']);
  assert.deepEqual(ids(await service.search('CAFE\u0301')), ['n-ccc33333']);
  assert.deepEqual(ids(await service.search('ÉCOLE')), ['n-ccc33333']);

  await assert.rejects(
    () => service.search('release', { tagMode: 'none' as never }),
    /tag mode must be one of: any, all/,
  );
  await assert.rejects(
    () => service.search('release', { tags: 42 as never }),
    /tag filter must be a string or an array of strings/,
  );
  await assert.rejects(() => service.search('   '), /search query must not be empty/);

  assert.deepEqual(
    ids(await service.filter({ tags: ['work', 'ops'] })),
    ['n-aaa11111', 'n-bbb22222', 'n-ccc33333'],
  );
  assert.deepEqual(ids(await service.filter({ tags: 'ops', sort: 'id' })), ['n-ccc33333']);
  assert.deepEqual(
    ids(await service.filter({ query: 'notes', tags: ['ops'], tagMode: 'all' })),
    ['n-ccc33333'],
  );
  assert.deepEqual(ids(await service.filter({ query: 'notes', tags: ['work', 'ops'] })), ['n-ccc33333']);
  assert.deepEqual(
    ids(await service.filter({ query: 'release', tags: ['work'], sort: 'id' })),
    ['n-aaa11111', 'n-bbb22222'],
  );
});

test('NotesService filter rejects empty criteria without reading storage', async () => {
  const { service } = makeService([]);
  await assert.rejects(
    () => service.filter({}),
    /filter criteria requires a query or at least one tag/,
  );
  await assert.rejects(
    () => service.filter({ query: '   ' }),
    /filter criteria requires a query or at least one tag/,
  );
});

test('NotesService.listTags returns ordered statistics and handles empty stores', async () => {
  const notes = [
    note({ id: 'n-aaa11111', tags: ['work', 'dev'] }),
    note({ id: 'n-bbb22222', tags: ['work'] }),
    note({ id: 'n-ccc33333', tags: ['ops', 'dev'] }),
  ];
  const { service } = makeService(notes);
  assert.deepEqual(
    (await service.listTags()).map((stat) => [stat.tag, stat.count]),
    [
      ['dev', 2],
      ['work', 2],
      ['ops', 1],
    ],
  );
  assert.deepEqual((await service.listTags({ minCount: 2 })).map((stat) => stat.tag), ['dev', 'work']);
  assert.deepEqual((await service.listTags({ limit: 1 })).map((stat) => stat.tag), ['dev']);
  assert.deepEqual(await makeService([]).service.listTags(), []);
});

test('NotesService batch operations are atomic, skip no-op writes and respect the injected clock', async () => {
  const now = new Date('2026-02-01T00:00:00.000Z');
  const initial = [
    note({ id: 'n-aaa11111', title: 'A', tags: ['work'], updatedAt: '2026-01-05T00:00:00.000Z' }),
    note({ id: 'n-bbb22222', title: 'B', tags: ['work'], updatedAt: '2026-01-04T00:00:00.000Z' }),
    note({ id: 'n-ccc33333', title: 'C', tags: ['ops'], updatedAt: '2026-01-03T00:00:00.000Z' }),
  ];
  const { store, service } = makeService(initial, now);

  const noop = await service.batchRemove([]);
  assert.deepEqual(noop.removed, []);
  assert.equal(store.writes, 0);

  await assert.rejects(
    () => service.batchRemove(['n-aaa11111', 'n-missing1']),
    (error: unknown) => error instanceof NotFoundError,
  );
  assert.equal(store.writes, 0, 'failed strict batch must not write');
  assert.equal(store.notes.length, 3);

  const best = await service.batchRemove(['n-aaa11111', 'n-missing1'], { mode: 'best-effort' });
  assert.deepEqual(ids(best.removed), ['n-aaa11111']);
  assert.deepEqual(best.skipped, ['n-missing1']);
  assert.equal(store.writes, 1);
  assert.deepEqual(ids(store.notes), ['n-bbb22222', 'n-ccc33333']);

  // Duplicate targets (full id plus prefix) update each note once in one write.
  const tagged = await service.batchAddTags(['n-bbb22222', 'n-ccc33333', 'n-bbb'], ['Docs']);
  assert.deepEqual(ids(tagged.updated), ['n-bbb22222', 'n-ccc33333']);
  assert.deepEqual(tagged.updated[0].tags, ['work', 'docs']);
  assert.deepEqual(tagged.updated[1].tags, ['ops', 'docs']);
  assert.equal(tagged.updated[0].updatedAt, '2026-02-01T00:00:00.000Z');
  assert.equal(store.writes, 2);

  // Idempotent re-tag and empty tag sets do not write.
  const noChange = await service.batchAddTags(['n-bbb22222'], ['DOCS']);
  assert.deepEqual(noChange.updated, []);
  assert.deepEqual(noChange.unchanged, ['n-bbb22222']);
  assert.equal(store.writes, 2);

  const emptyTags = await service.batchAddTags(['n-bbb22222'], []);
  assert.deepEqual(emptyTags.updated, []);
  assert.equal(store.writes, 2);

  const untagged = await service.batchRemoveTags(['n-bbb22222'], 'docs');
  assert.deepEqual(untagged.updated[0].tags, ['work']);
  assert.equal(store.writes, 3);

  const untagAgain = await service.batchRemoveTags(['n-bbb22222'], 'docs');
  assert.deepEqual(untagAgain.updated, []);
  assert.deepEqual(untagAgain.unchanged, ['n-bbb22222']);
  assert.equal(store.writes, 3);

  await assert.rejects(
    () => service.batchAddTags(['n-ccc33333', 'n-missing1'], 'docs'),
    (error: unknown) => error instanceof NotFoundError,
  );
  assert.equal(store.writes, 3, 'failed strict tag batch must not write');
});

test('NotesService rejects batch tag additions that exceed the configured maxTags', async () => {
  const fullTags = Array.from({ length: 10 }, (_, index) => `t${index}`);
  const notes = [note({ id: 'n-aaa11111', tags: fullTags })];
  const { store, service } = makeService(notes);

  await assert.rejects(
    () => service.batchAddTags(['n-aaa11111'], 'extra'),
    /would have 11 tag\(s\), exceeding the limit of 10/,
  );
  assert.equal(store.writes, 0);
  assert.equal(store.notes[0].tags.length, 10);
});
