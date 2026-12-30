// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The report form's groups: up to three columns, each from a menu, with a
// second menu for the period where the column holds a date.

import { FormField, Select } from '@pixel-scientists/ui';

import { groupOf, timeBuckets, timeColumnTypes } from '../../contracts/index.ts';
import { columnWords, plainName } from '../format.ts';
import { canGroupBy } from './reportDraft.ts';

const LABELS = ['First by', 'Then by', 'And then by'] as const;
/** The period of a date that is not put into months or years. */
const AS_IT_IS = 'each';

export function GroupsField({
  columns,
  groups,
  error,
  onChange,
}: {
  columns: readonly [string, { type: string }][];
  groups: readonly string[];
  error: string | undefined;
  onChange: (groups: string[]) => void;
}) {
  const typeOf = (column: string) => columns.find(([name]) => name === column)?.[1].type ?? 'text';
  const isTime = (column: string) => timeColumnTypes.includes(typeOf(column));
  /** Puts a group in its place. An empty one is taken out, and any after it move up. */
  const change = (at: number, group: string) => {
    const next = [...groups];
    next[at] = group;
    onChange(next.filter((each) => each !== ''));
  };
  const taken = groups.map((group) => groupOf(group).column);

  return (
    <fieldset id="groupBy" tabIndex={-1} className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 text-body font-medium text-ink">Group by</legend>
      <p className="text-sm text-muted">
        {groups.length === 0
          ? 'With no group, the report is one figure. Choose a column to break it down.'
          : 'A figure for each group. Choose up to 3 columns.'}
      </p>
      {error !== undefined && <p className="text-body font-medium text-danger">{error}</p>}
      {LABELS.slice(0, groups.length + 1).map((label, index) => {
        const group = groups[index] ?? '';
        const { column, bucket } = groupOf(group);
        return (
          <div key={label} className="flex flex-wrap items-end gap-3">
            <div className="min-w-48 flex-1">
              <FormField label={label} id={`group-${String(index)}`}>
                <Select
                  value={column}
                  onChange={(event) => {
                    const chosen = event.target.value;
                    change(index, isTime(chosen) ? `month.${chosen}` : chosen);
                  }}
                >
                  <option value="">Nothing</option>
                  {columns
                    .filter(
                      ([name, { type }]) =>
                        name === column || (canGroupBy(name, type) && !taken.includes(name)),
                    )
                    .map(([name]) => (
                      <option key={name} value={name}>
                        {plainName(columnWords(name))}
                      </option>
                    ))}
                </Select>
              </FormField>
            </div>
            {isTime(column) && (
              <div className="min-w-40 flex-1">
                <FormField
                  label={`${plainName(columnWords(column))}, by`}
                  id={`group-${String(index)}-period`}
                >
                  <Select
                    value={bucket ?? AS_IT_IS}
                    onChange={(event) => {
                      const period = event.target.value;
                      change(index, period === AS_IT_IS ? column : `${period}.${column}`);
                    }}
                  >
                    {timeBuckets.map((each) => (
                      <option key={each} value={each}>
                        {plainName(each)}
                      </option>
                    ))}
                    {/* A time of day makes a group of nearly every row, so it stays only where a report has it. */}
                    {(typeOf(column) === 'date' || bucket === null) && (
                      <option value={AS_IT_IS}>
                        {typeOf(column) === 'date' ? 'Day' : 'Exact time'}
                      </option>
                    )}
                  </Select>
                </FormField>
              </div>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}
