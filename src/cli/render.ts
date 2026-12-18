import type { BatchRemoveResult, BatchTagResult, TagStat } from '../core/models/features.ts';
import type { Note, NoteSummary } from '../core/note.ts';
import type { DateDisplayFormat } from '../utils/dates.ts';
import { formatDate } from '../utils/dates.ts';

export function renderJson(value: unknown, pretty: boolean): string {
  return JSON.stringify(value, null, pretty ? 2 : 0) ?? 'null';
}

export function renderSummaryList(
  summaries: readonly NoteSummary[],
  dateFormat: DateDisplayFormat,
): string[] {
  if (summaries.length === 0) return ['No notes found.'];
  const idWidth = Math.max(...summaries.map((summary) => summary.id.length));
  return summaries.map((summary) => {
    const tags = summary.tags.length > 0 ? `  [${summary.tags.join(', ')}]` : '';
    return `${summary.id.padEnd(idWidth)}  ${formatDate(summary.updatedAt, dateFormat)}  ${summary.title}${tags}`;
  });
}

export function renderNote(note: Note, dateFormat: DateDisplayFormat): string[] {
  const lines: string[] = [
    `ID: ${note.id}`,
    `Title: ${note.title}`,
    `Tags: ${note.tags.length > 0 ? note.tags.join(', ') : '-'}`,
    `Created: ${formatDate(note.createdAt, dateFormat)}`,
    `Updated: ${formatDate(note.updatedAt, dateFormat)}`,
    'Body:',
  ];
  if (note.body.length === 0) {
    lines.push('  (empty)');
  } else {
    for (const line of note.body.split('\n')) lines.push(`  ${line}`);
  }
  return lines;
}
