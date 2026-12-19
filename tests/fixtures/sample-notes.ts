import type { Note } from '../../src/core/models/note.ts';
import type { CreateNoteInput } from '../../src/core/models/note.ts';
import { makeNote } from '../fixtures.ts';

/**
 * Shared sample notes used across unit suites.
 *
 * Recency ordering: alpha (Jan 3) -> beta (Jan 2 09:00, created Jan 2) ->
 * gamma (Jan 2 09:00, created Jan 1). Beta and gamma share `updatedAt`, so
 * their order exercises the `createdAt` tie-breaker.
 */
export const sampleNotes: readonly Note[] = Object.freeze([
  makeNote({
    id: 'n-alpha001',
    title: 'Alpha release',
    body: 'First release notes',
    tags: ['dev', 'release'],
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-03T10:00:00.000Z',
  }),
  makeNote({
    id: 'n-beta0002',
    title: 'Beta plan',
    body: 'Planning the beta',
    tags: ['dev'],
    createdAt: '2026-01-02T09:00:00.000Z',
    updatedAt: '2026-01-02T09:00:00.000Z',
  }),
  makeNote({
    id: 'n-gamma003',
    title: 'Gamma ops',
    body: 'Operational runbook',
    tags: ['ops'],
    createdAt: '2026-01-01T08:00:00.000Z',
    updatedAt: '2026-01-02T09:00:00.000Z',
  }),
]);

export const sampleNoteInput: CreateNoteInput = {
  title: '  Ship checklist  ',
  body: 'Line one\r\nLine two',
  tags: [' Dev ', 'release', 'DEV'],
};
