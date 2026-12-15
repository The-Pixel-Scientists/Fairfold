// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The record of processing as one CSV file (#191): every processing activity
// the funder added, then every table from the generated record, in the
// Article 30(1) headings. It holds no personal data, so it is made in the
// browser from what the screens read and is not an audited download.

import { call } from '@pixel-scientists/domain/api';
import { csvText, modules } from '@pixel-scientists/domain/platform';

import {
  getProcessingRecord,
  listProcessingActivities,
  listProcessors,
} from '../../contracts/index.ts';
import type { ProcessingActivity, ProcessingRecord, Processor } from '../../contracts/index.ts';
import { basisWords, categoryWords, conditionWords, subjectWords } from '../words.ts';

const HEADING = [
  'Record',
  'Kind',
  'Purpose',
  'Lawful basis',
  'Special category condition',
  'Kinds of data',
  'Whose data',
  'Recipients',
  'Processors',
  'Transfers abroad',
  'Retention',
  'Security measures',
] as const;

const words = (values: readonly string[], list: Readonly<Record<string, string>>) =>
  values.map((value) => list[value] ?? value).join('; ');

/** Every page of a paged list. */
async function all<T>(
  read: (cursor: string | undefined) => Promise<{ items: T[]; next: string | null }>,
) {
  const items: T[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await read(cursor);
    items.push(...page.items);
    if (page.next === null) return items;
    cursor = page.next;
  }
}

/** The register's CSV text, from what was read. */
export function registerCsv(
  record: ProcessingRecord,
  activities: readonly ProcessingActivity[],
  processors: readonly Processor[],
): string {
  const names = new Map(processors.map((processor) => [processor.id, processor.name]));
  const processorNames = (ids: readonly string[]) =>
    ids.map((id) => names.get(id) ?? 'A processor').join('; ');
  return csvText(HEADING, [
    ...activities.map((activity) => [
      activity.name,
      'Activity',
      activity.purpose,
      basisWords[activity.legalBasis],
      activity.specialCategoryCondition === null
        ? ''
        : conditionWords[activity.specialCategoryCondition],
      words(activity.dataCategories, categoryWords),
      words(activity.subjectCategories, subjectWords),
      activity.recipients,
      processorNames(activity.processorIds),
      activity.transfersAbroad,
      activity.retention,
      activity.securityMeasures,
    ]),
    ...record.tables.map((table) => [
      `${table.table} (${modules[table.module].label})`,
      'Table',
      table.purpose,
      table.legalBasis === null ? '' : basisWords[table.legalBasis],
      '',
      words(table.dataCategories, categoryWords),
      table.subjectPaths.join('; '),
      '',
      processorNames(table.processorIds),
      '',
      `${table.retention.rule.replaceAll('_', ' ')}, ${table.retention.days === null ? 'no fixed period' : `${String(table.retention.days)} days`}`,
      '',
    ]),
  ]);
}

/** Reads the whole register and offers it to the browser to save. */
export async function downloadRegister(today: string): Promise<void> {
  const [record, activities, processors] = await Promise.all([
    call(getProcessingRecord, {}),
    all((cursor) =>
      call(listProcessingActivities, { query: cursor === undefined ? {} : { cursor } }).then(
        ({ activities: items, nextCursor }) => ({ items, next: nextCursor }),
      ),
    ),
    all((cursor) =>
      call(listProcessors, { query: cursor === undefined ? {} : { cursor } }).then(
        ({ processors: items, nextCursor }) => ({ items, next: nextCursor }),
      ),
    ),
  ]);
  const url = URL.createObjectURL(
    new Blob([registerCsv(record, activities, processors)], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `record-of-processing-${today}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
