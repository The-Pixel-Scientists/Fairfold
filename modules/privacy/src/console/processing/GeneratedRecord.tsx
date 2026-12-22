// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The generated record of processing, one section for each tool. The record
// has a row for every table in every tool, which is hundreds of rows, so it
// opens with what a data protection lead looks for first (how much holds
// personal or special category data, and in which tools) and keeps each
// tool's tables folded away until asked for.

import { LANGUAGE, modules } from '@pixel-scientists/domain/platform';
import { DataTable } from '@pixel-scientists/ui';

import type { ProcessingRecord } from '../../contracts/index.ts';
import { basisWords, categoryWords } from '../words.ts';

type Row = ProcessingRecord['tables'][number];

const retentionText = ({ rule, days }: Row['retention']) =>
  `${rule.replaceAll('_', ' ')}, ${days === null ? 'no fixed period' : `${String(days)} days`}`;

const words = (values: readonly string[], list: Readonly<Record<string, string>>) =>
  values.map((value) => list[value] ?? value).join(', ');

const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

const isPersonal = (row: Row) =>
  row.sensitivity === 'personal' || row.sensitivity === 'special_category';

interface Group {
  readonly label: string;
  readonly rows: readonly Row[];
  readonly personal: number;
  readonly special: number;
}

export function groupByTool(tables: readonly Row[]): readonly Group[] {
  const byTool = new Map<Row['module'], Row[]>();
  for (const row of tables) byTool.set(row.module, [...(byTool.get(row.module) ?? []), row]);
  return [...byTool.entries()]
    .map(([module, rows]) => ({
      label: modules[module].label,
      rows,
      personal: rows.filter(isPersonal).length,
      special: rows.filter((row) => row.sensitivity === 'special_category').length,
    }))
    .toSorted((a, b) => a.label.localeCompare(b.label, LANGUAGE));
}

/** What a tool's folded section says about it before it is opened. */
export function groupSummary(group: Pick<Group, 'rows' | 'personal' | 'special'>) {
  return [
    count(group.rows.length, 'table', 'tables'),
    `${String(group.personal)} with personal data`,
    ...(group.special === 0 ? [] : [`${String(group.special)} with special category data`]),
  ].join(', ');
}

export function GeneratedRecord({
  tables,
  processorName,
}: {
  tables: readonly Row[];
  processorName: (id: string) => string;
}) {
  const groups = groupByTool(tables);
  const personal = tables.filter(isPersonal).length;
  const special = tables.filter((row) => row.sensitivity === 'special_category').length;

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Tools', groups.length],
          ['Tables', tables.length],
          ['Hold personal data', personal],
          ['Hold special category data', special],
        ].map(([term, value]) => (
          <div key={term} className="rounded-md border border-divider px-4 py-3">
            <dt className="text-sm text-muted">{term}</dt>
            <dd className="text-xl font-semibold text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-body text-muted">
        Each table's purpose, lawful basis and retention come from how the tool classifies its
        fields. Open a tool to see its tables.
      </p>
      <ul className="flex flex-col divide-y divide-divider border-y border-divider">
        {groups.map((group) => (
          <li key={group.label}>
            <details className="group">
              <summary className="flex min-h-target cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 py-2 marker:hidden [&::-webkit-details-marker]:hidden">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  className="size-3.5 text-muted transition-transform duration-(--motion-fast) group-open:rotate-90"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m6 3.5 4.5 4.5L6 12.5" />
                </svg>
                <span className="font-medium text-ink">{group.label}</span>
                <span className="text-sm text-muted">{groupSummary(group)}</span>
              </summary>
              <div className="pb-4">
                <DataTable
                  caption={`${group.label}: record of processing, one row for each table`}
                  captionHidden
                  rows={group.rows}
                  rowKey={(row) => row.table}
                  columns={[
                    {
                      key: 'table',
                      header: 'Table',
                      rowHeader: true,
                      cell: (row) => <code className="text-sm">{row.table}</code>,
                    },
                    {
                      key: 'category',
                      header: 'Kinds of data',
                      cell: (row) => words(row.dataCategories, categoryWords) || 'Not set',
                    },
                    {
                      key: 'sensitivity',
                      header: 'Sensitivity',
                      cell: (row) => row.sensitivity.replaceAll('_', ' '),
                    },
                    {
                      key: 'retention',
                      header: 'Retention',
                      cell: (row) => retentionText(row.retention),
                    },
                    {
                      key: 'subject',
                      header: 'Reaches a person through',
                      cell: (row) => row.subjectPaths.join(', ') || 'Not about a person',
                    },
                    {
                      key: 'purpose',
                      header: 'Purpose',
                      cell: (row) => row.purpose || 'Not set',
                    },
                    {
                      key: 'basis',
                      header: 'Lawful basis',
                      cell: (row) =>
                        row.legalBasis === null ? 'Not set' : basisWords[row.legalBasis],
                    },
                    {
                      key: 'processors',
                      header: 'Processors',
                      cell: (row) => row.processorIds.map(processorName).join(', ') || 'None',
                    },
                  ]}
                />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
