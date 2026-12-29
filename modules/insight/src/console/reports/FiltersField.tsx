// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The report form's filters: which rows count. Each is a sentence to finish,
// such as "Due on / is before / Today", and a row counts only when every
// one of them is true.

import type { WarehouseTableName } from '@pixel-scientists/domain/warehouse';
import {
  Button,
  DateInput,
  FormField,
  Input,
  LoadingState,
  Select,
  useLoad,
} from '@pixel-scientists/ui';

import { loadColumnValues } from '../api.ts';
import { columnWords, plainName } from '../format.ts';
import {
  asksOf,
  dayChoices,
  newFilter,
  operatorsFor,
  operatorWords,
  takesValue,
} from './filters.ts';
import type { DraftFilter } from './filters.ts';
import { showGroup } from './ReportResult.tsx';

const MAX_FILTERS = 10;
const OWN_DATE = 'date';

interface ValueProps {
  source: string;
  filter: DraftFilter;
  id: string;
  onChange: (value: string) => void;
}

/** One of the values the column holds now. Where they cannot be listed, it is typed. */
function ChoiceValue({ source, filter, id, onChange }: ValueProps) {
  const { state } = useLoad(loadValues, `${source} ${filter.field}`);
  if (state.status === 'loading') return <LoadingState label="Loading what it can be" />;
  const { values, more } = state.status === 'ready' ? state.value : { values: [], more: false };
  const known = values.some(({ value }) => value === filter.value);
  const typed = (state.status === 'failed' || more) && !filter.field.endsWith('_id');
  return (
    <FormField label="What" id={id}>
      {typed ? (
        <Input
          value={filter.value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <Select
          value={filter.value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        >
          <option value="">{values.length === 0 ? 'Nothing to choose yet' : 'Choose one'}</option>
          {values.map(({ value, label }) => (
            <option key={value} value={value}>
              {label ?? showGroup(value)}
            </option>
          ))}
          {filter.value !== '' && !known && (
            <option value={filter.value}>
              {filter.field.endsWith('_id') ? 'One no longer listed' : showGroup(filter.value)}
            </option>
          )}
        </Select>
      )}
    </FormField>
  );
}

const loadValues = (key: string) => {
  const [source = '', column = ''] = key.split(' ');
  return loadColumnValues({ source: source as WarehouseTableName, column });
};

/** A day worked out each time the report runs, or one date for good. */
function DayValue({ filter, id, onChange }: Omit<ValueProps, 'source'>) {
  const relative = dayChoices.some(({ value }) => value === filter.value);
  return (
    <>
      <FormField label="When" id={id}>
        <Select
          value={relative ? filter.value : OWN_DATE}
          onChange={(event) => {
            onChange(event.target.value === OWN_DATE ? '' : event.target.value);
          }}
        >
          {dayChoices.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
          <option value={OWN_DATE}>A date you enter</option>
        </Select>
      </FormField>
      {!relative && (
        <DateInput
          legend="Date"
          id={`${id}-date`}
          value={filter.value}
          onChange={(value) => {
            onChange(value ?? '');
          }}
        />
      )}
    </>
  );
}

function Value(props: ValueProps) {
  const { source, filter, id, onChange } = props;
  const asks = asksOf(source, filter.field);
  if (!takesValue(filter.operator)) return null;
  if (asks === 'day') return <DayValue filter={filter} id={id} onChange={onChange} />;
  if (asks === 'choice') return <ChoiceValue key={`${source} ${filter.field}`} {...props} />;
  if (asks === 'yesno') {
    return (
      <FormField label="What" id={id}>
        <Select
          value={filter.value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        >
          <option value="true">Yes</option>
          <option value="false">No</option>
        </Select>
      </FormField>
    );
  }
  return (
    <FormField label={asks === 'money' ? 'Amount, such as 1,250.00' : 'Number'} id={id}>
      <Input
        inputMode="decimal"
        value={filter.value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </FormField>
  );
}

export function FiltersField({
  source,
  columns,
  filters,
  error,
  onChange,
}: {
  source: string;
  columns: readonly string[];
  filters: readonly DraftFilter[];
  error: string | undefined;
  onChange: (filters: DraftFilter[]) => void;
}) {
  const first = columns[0];
  const change = (at: number, filter: DraftFilter) => {
    onChange(filters.map((each, index) => (index === at ? filter : each)));
  };
  return (
    <fieldset id="filters" tabIndex={-1} className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 text-body font-medium text-ink">Only count rows where</legend>
      <p className="text-sm text-muted">
        {filters.length === 0
          ? 'Every row counts. Add a filter to count some of them, such as those due before today.'
          : 'A row counts only when all of these are true.'}
      </p>
      {error !== undefined && <p className="text-body font-medium text-danger">{error}</p>}
      {filters.length > 0 && (
        <ol aria-label="Filters" className="flex flex-col gap-3">
          {filters.map((filter, index) => {
            const asks = asksOf(source, filter.field);
            const id = `filter-${filter.id}`;
            const place = `filter ${String(index + 1)}, ${columnWords(filter.field)}`;
            return (
              <li
                key={filter.id}
                className="flex flex-wrap items-end gap-3 rounded-lg border border-divider bg-surface p-3"
              >
                <div className="min-w-40 flex-1">
                  <FormField label="Column" id={`${id}-column`}>
                    <Select
                      value={filter.field}
                      onChange={(event) => {
                        change(index, { ...newFilter(source, event.target.value), id: filter.id });
                      }}
                    >
                      {columns.map((name) => (
                        <option key={name} value={name}>
                          {plainName(columnWords(name))}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                </div>
                <div className="min-w-36 flex-1">
                  <FormField label="Test" id={`${id}-operator`}>
                    <Select
                      value={filter.operator}
                      onChange={(event) => {
                        const operator = operatorsFor(asks, filter.operator).find(
                          (each) => each === event.target.value,
                        );
                        if (operator !== undefined) change(index, { ...filter, operator });
                      }}
                    >
                      {operatorsFor(asks, filter.operator).map((operator) => (
                        <option key={operator} value={operator}>
                          {operatorWords(asks, operator)}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                </div>
                {takesValue(filter.operator) && (
                  <div className="flex min-w-48 flex-1 flex-col gap-3">
                    <Value
                      source={source}
                      filter={filter}
                      id={`${id}-value`}
                      onChange={(value) => {
                        change(index, { ...filter, value });
                      }}
                    />
                  </div>
                )}
                <Button
                  aria-label={`Remove ${place}`}
                  onClick={() => {
                    onChange(filters.filter((_, at) => at !== index));
                  }}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ol>
      )}
      {filters.length < MAX_FILTERS && first !== undefined && (
        <Button
          className="self-start"
          onClick={() => {
            onChange([...filters, newFilter(source, first)]);
          }}
        >
          Add a filter
        </Button>
      )}
    </fieldset>
  );
}
