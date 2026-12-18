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

export function renderTagStats(stats: readonly TagStat[]): string[] {
  if (stats.length === 0) return ['No tags found.'];
  const width = Math.max(...stats.map((stat) => stat.tag.length));
  return stats.map((stat) => `${stat.tag.padEnd(width)}  ${stat.count}`);
}

export function renderBatchRemove(result: BatchRemoveResult): string[] {
  const lines: string[] = [];
  if (result.removed.length === 0) {
    lines.push('No notes removed.');
  } else {
    lines.push(`Removed ${result.removed.length} note${result.removed.length === 1 ? '' : 's'}:`);
    for (const note of result.removed) lines.push(`  ${note.id}: ${note.title}`);
  }
  for (const target of result.skipped) lines.push(`Skipped ${target} (not found)`);
  return lines;
}

export function renderBatchTag(action: 'tag' | 'untag', result: BatchTagResult): string[] {
  const verb = action === 'tag' ? 'Tagged' : 'Untagged';
  const lines: string[] = [];
  if (result.updated.length === 0) {
    lines.push('No notes changed.');
  } else {
    lines.push(`${verb} ${result.updated.length} note${result.updated.length === 1 ? '' : 's'}:`);
    for (const note of result.updated) {
      const tags = note.tags.length > 0 ? ` [${note.tags.join(', ')}]` : '';
      lines.push(`  ${note.id}: ${note.title}${tags}`);
    }
  }
  for (const target of result.skipped) lines.push(`Skipped ${target} (not found)`);
  return lines;
}
