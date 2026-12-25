// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The form a segment is saved from, new or changed.

import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Panel,
  Select,
  Textarea,
  WhenLoaded,
  formText,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';

import { MAX_SEGMENT_FILTERS, segmentFields } from '../../contracts/index.ts';
import type { Segment, SegmentField, SegmentOperator } from '../../contracts/index.ts';
import { useRelationshipKindChoices } from '../relationships/kinds.ts';
import { changeSegment, loadLists, saveSegment } from './api.ts';
import { ownFieldChoices, useOwnFields } from './ownFields.ts';
import { fieldLabels, filterFields, operatorLabels, valueChoices } from './words.ts';

/** One filter as the builder holds it. Its values live here and in the request, never in an address. */
interface Row {
  id: string;
  field: SegmentField;
  operator: SegmentOperator;
  value: string;
}

const operatorsOf = (field: SegmentField) =>
  segmentFields[field].operators as readonly SegmentOperator[];

/** A saved segment's filters. Each keeps its id, so its history says which one changed. */
const rowsOf = (segment: Segment): Row[] =>
  Object.entries(segment.filters).map(([id, filter]) => ({ id, ...filter }));

const newRow = (): Row => ({
  id: crypto.randomUUID(),
  field: 'kind',
  operator: 'eq',
  value: 'organisation',
});

/** `contact_for` is offered only on a filter that already has it, from a segment made through the API. */
const offered = (field: SegmentField): readonly SegmentField[] =>
  field === 'contact_for' ? [...filterFields, field] : filterFields;

const loadFirstLists = () => loadLists(null);

function Value({
  row,
  lists,
  onChange,
}: {
  row: Row;
  lists: readonly { id: string; name: string }[];
  onChange: (value: string) => void;
}) {
  const kinds = useRelationshipKindChoices(row.field === 'relationship');
  const ownFields = useOwnFields(row.field === 'own_field');
  const choices =
    row.field === 'list'
      ? lists.map(({ id, name }) => ({ value: id, label: name }))
      : row.field === 'relationship'
        ? kinds
        : row.field === 'own_field'
          ? ownFieldChoices(ownFields)
          : row.field === 'contact_for'
            ? []
            : valueChoices(row.field);
  return choices === null ? (
    <Input
      type="date"
      value={row.value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  ) : (
    <Select
      value={row.value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    >
      <option value="">Choose a value</option>
      {row.value !== '' && !choices.some(({ value }) => value === row.value) && (
        <option value={row.value}>The one already saved</option>
      )}
      {choices.map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </Select>
  );
}

export interface SegmentBuilderProps {
  /** The segment to change. Left out, the form saves a new one. */
  readonly segment?: Segment;
  readonly onSaved: (saved: Segment) => void;
  readonly onCancel?: () => void;
}

function Builder({
  lists,
  segment,
  onSaved,
  onCancel,
}: SegmentBuilderProps & { lists: readonly { id: string; name: string }[] }) {
  const [rows, setRows] = useState<Row[]>(() =>
    segment === undefined ? [newRow()] : rowsOf(segment),
  );
  const key = useRef(crypto.randomUUID());
  const opened = useOpened(segment);

  const form = useSubmit(['name', 'description', 'filters'], async (data) => {
    const description = formText(data, 'description');
    const body = {
      name: formText(data, 'name'),
      ...(description === '' ? {} : { description }),
      filters: Object.fromEntries(
        rows.map(({ id, field, operator, value }) => [id, { field, operator, value }]),
      ),
    };
    const saved =
      segment === undefined
        ? await saveSegment(body, key.current)
        : await opened((options) => changeSegment(segment.id, body, options));
    key.current = crypto.randomUUID();
    onSaved(saved);
  });

  function change(id: string, next: Partial<Row>) {
    setRows((now) =>
      now.map((row) => {
        if (row.id !== id) return row;
        const updated = { ...row, ...next };
        if (next.field !== undefined) {
          updated.operator = operatorsOf(next.field)[0] ?? 'eq';
          updated.value = '';
        }
        return updated;
      }),
    );
  }

  return (
    <Panel title={segment === undefined ? 'Build a segment' : 'Change this segment'}>
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <FormField label="Name" error={form.errorFor('name')} id="name" className="max-w-sm">
          <Input name="name" autoComplete="off" defaultValue={segment?.name} />
        </FormField>
        <FormField
          label="Description"
          hint="Optional."
          error={form.errorFor('description')}
          id="description"
          className="max-w-lg"
        >
          <Textarea name="description" rows={2} defaultValue={segment?.description ?? ''} />
        </FormField>
        <fieldset className="flex flex-col gap-3">
          <legend className="text-body font-medium text-ink">
            Records match when all of these are true
          </legend>
          {rows.map((row, index) => (
            <div key={row.id} className="flex flex-wrap items-end gap-3">
              <FormField label={`Field ${String(index + 1)}`}>
                <Select
                  value={row.field}
                  onChange={(event) => {
                    change(row.id, { field: event.target.value as SegmentField });
                  }}
                >
                  {offered(row.field).map((field) => (
                    <option key={field} value={field}>
                      {fieldLabels[field]}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={`Comparison ${String(index + 1)}`}>
                <Select
                  value={row.operator}
                  onChange={(event) => {
                    change(row.id, { operator: event.target.value as SegmentOperator });
                  }}
                >
                  {operatorsOf(row.field).map((operator) => (
                    <option key={operator} value={operator}>
                      {operatorLabels[operator]}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={`Value ${String(index + 1)}`}>
                <Value
                  row={row}
                  lists={lists}
                  onChange={(value) => {
                    change(row.id, { value });
                  }}
                />
              </FormField>
              {rows.length > 1 && (
                <Button
                  onClick={() => {
                    setRows((now) => now.filter(({ id }) => id !== row.id));
                  }}
                >
                  {`Remove filter ${String(index + 1)}`}
                </Button>
              )}
            </div>
          ))}
          {form.errorFor('filters') !== undefined && (
            <p role="alert" className="text-body text-danger">
              {form.errorFor('filters')}
            </p>
          )}
          <div>
            <Button
              onClick={() => {
                setRows((now) => [...now, newRow()]);
              }}
              aria-disabled={rows.length >= MAX_SEGMENT_FILTERS || undefined}
            >
              Add filter
            </Button>
          </div>
        </fieldset>
        <p className="text-sm text-muted">
          Saving records the segment as a new version. Saving sends nothing to anyone.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save segment
          </Button>
          {onCancel !== undefined && <Button onClick={onCancel}>Cancel</Button>}
        </div>
      </form>
    </Panel>
  );
}

/** Reads the lists a filter can name, then shows the builder. */
export function SegmentBuilder(props: SegmentBuilderProps) {
  const lists = useLoad(loadFirstLists);
  return (
    <WhenLoaded state={lists.state} label="Loading the segment builder" retry={lists.retry}>
      {(page) => <Builder {...props} lists={page.items} />}
    </WhenLoaded>
  );
}
