// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which rows a report counts, in words, so nobody reads a figure without
// knowing what was left out of it.

import type { WarehouseTableName } from '@pixel-scientists/domain/warehouse';
import { useCan, useLoad } from '@pixel-scientists/ui';

import type { ReportDefinition } from '../../contracts/index.ts';
import { loadColumnValues } from '../api.ts';
import { columnWords, plainName } from '../format.ts';
import { asksOf, operatorWords, takesValue, valueWords } from './filters.ts';
import type { Filter } from './filters.ts';

const UNNAMED = 'one that was chosen';

const loadValues = (key: string) => {
  const [source = '', column = ''] = key.split(' ');
  return loadColumnValues({ source: source as WarehouseTableName, column });
};

/** A record by its name, which only a member who sets up reports can look up. */
function RecordName({ source, filter }: { source: string; filter: Filter }) {
  const { state } = useLoad(loadValues, `${source} ${filter.field}`);
  const found =
    state.status === 'ready'
      ? state.value.values.find(({ value }) => value === filter.value)
      : undefined;
  return <>{found?.label ?? UNNAMED}</>;
}

export function FilterWords({
  report: { source, filters },
}: {
  report: Extract<ReportDefinition, { kind: 'warehouse' }>;
}) {
  const canManage = useCan('insight.reports.manage');
  return (
    <ul role="list" className="flex flex-col gap-0.5">
      {Object.entries(filters).map(([id, filter]) => {
        const asks = asksOf(source, filter.field);
        const words = takesValue(filter.operator) ? valueWords(source, filter) : '';
        return (
          <li key={id}>
            {plainName(columnWords(filter.field))} {operatorWords(asks, filter.operator)}{' '}
            {words ??
              (canManage && asks === 'choice' ? (
                <RecordName source={source} filter={filter} />
              ) : (
                UNNAMED
              ))}
          </li>
        );
      })}
    </ul>
  );
}
