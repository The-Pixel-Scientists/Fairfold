// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A record's values for the funder's own fields (issue 180), on an
// organisation's or a grant's page. It shows nothing at all when the funder
// has defined no fields for that kind of record, so a funder that never uses
// them never sees an empty box. Staff who may change the record change the
// values in place; the server checks each against its field.

import {
  editableNumber,
  minorDigitsOf,
  minorFrom,
  plainAmount,
  plainMoney,
  plainNumber,
  formatMoney,
  type Currency,
  MAX_CUSTOM_LONG_TEXT,
  MAX_CUSTOM_TEXT,
  offeredOptions,
  type CustomField,
  type CustomFieldValues,
  type CustomValue,
  type CustomValues,
} from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import { Button } from '../Button.tsx';
import { CheckboxGroup } from '../CheckboxGroup.tsx';
import { asProblem } from '../auth/problems.ts';
import { useLoad } from '../data/useLoad.tsx';
import { DateInput } from '../forms/DateInput.tsx';
import { FormField, Input, Select, Textarea } from '../FormField.tsx';
import { Panel } from '../layout/Panel.tsx';
import { RadioGroup } from '../RadioGroup.tsx';
import { useOpened, type OpenedAt } from '../tool/useOpened.ts';
import { SaidNotice } from '../working/SaidNotice.tsx';
import { FiguresPanel } from './FiguresPanel.tsx';
import { shownValue } from './shown.ts';

export interface CustomFieldsPanelProps {
  /** The record's id, passed to `load` and `save`. */
  readonly id: string;
  /** Reads the fields and values. Define it once, outside any component. */
  readonly load: (id: string) => Promise<CustomFieldValues>;
  /** Sends the values changed (null clears one) and answers the record's fields and values. `options` is for call(). */
  readonly save: (
    id: string,
    values: CustomValues,
    options: OpenedAt,
  ) => Promise<CustomFieldValues>;
  /** Whether the member may change the values. */
  readonly canEdit: boolean;
  /** Runs once a change is saved. Saving moves the time the record last changed, so read it again. */
  readonly onSaved?: (() => void) | undefined;
  readonly title?: string;
}

/** "£1,200.50" or "€1,200.50": the hint for a money field in the funder's base currency. */
const moneyExample = (currency: Currency) =>
  formatMoney({ amountMinor: minorDigitsOf(currency) === 0 ? 1_200 : 120_050, currency });

type Draft = Record<string, string | string[] | null>;

function draftOf(fields: readonly CustomField[], values: CustomValues, currency: Currency): Draft {
  return Object.fromEntries(
    fields.map((field): [string, string | string[] | null] => {
      const value = values[field.key];
      if (field.type === 'multi_choice') return [field.key, Array.isArray(value) ? value : []];
      if (field.type === 'date') return [field.key, typeof value === 'string' ? value : null];
      if (field.type === 'yes_no') {
        return [field.key, value === true ? 'yes' : value === false ? 'no' : ''];
      }
      if (field.type === 'money') {
        return [
          field.key,
          typeof value === 'number'
            ? editableNumber(plainMoney({ amountMinor: value, currency }))
            : '',
        ];
      }
      if (typeof value === 'number') return [field.key, editableNumber(value)];
      return [field.key, value === undefined || value === null ? '' : String(value)];
    }),
  );
}

/**
 * The values to send, or the first problem the page can name before sending.
 * Only what differs from `opened` goes: a field nobody touched keeps its value.
 */
function changeOf(
  fields: readonly CustomField[],
  draft: Draft,
  opened: Draft,
  currency: Currency,
): { values: CustomValues } | { problem: string } {
  const values: Record<string, CustomValue> = {};
  for (const field of fields) {
    const entry = draft[field.key];
    if (JSON.stringify(entry) === JSON.stringify(opened[field.key])) continue;
    if (field.type === 'multi_choice') {
      values[field.key] = Array.isArray(entry) && entry.length > 0 ? entry : null;
    } else if (field.type === 'yes_no') {
      values[field.key] = entry === 'yes' ? true : entry === 'no' ? false : null;
    } else if (field.type === 'number') {
      const text = typeof entry === 'string' ? entry.trim() : '';
      const plain = plainNumber(text);
      if (text === '') values[field.key] = null;
      else if (plain !== null) values[field.key] = Number(plain);
      else return { problem: `${field.label} must be a number, such as 1200` };
    } else if (field.type === 'money') {
      const text = typeof entry === 'string' ? entry.trim() : '';
      const minor = minorFrom(plainAmount(text) ?? '', currency);
      if (text === '') values[field.key] = null;
      else if (minor !== null) values[field.key] = minor;
      else {
        return {
          problem: `${field.label} must be an amount, such as ${moneyExample(currency)}`,
        };
      }
    } else if (field.type === 'date') {
      if (entry !== null && typeof entry === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(entry)) {
        return { problem: `${field.label} must be a real date, such as 1 4 2027` };
      }
      values[field.key] = typeof entry === 'string' && entry !== '' ? entry : null;
    } else {
      const text = typeof entry === 'string' ? entry.trim() : '';
      values[field.key] = text === '' ? null : text;
    }
  }
  return { values };
}

const boxId = (field: CustomField) => `custom-${field.key}`;

/** The browser's own input type for the kinds that have one. */
const inputTypes: Partial<Record<CustomField['type'], string>> = {
  email: 'email',
  url: 'url',
  phone: 'tel',
};

function ValueControl({
  field,
  value,
  has,
  currency,
  onChange,
}: {
  field: CustomField;
  value: string | string[] | null;
  /** The value the record has now. */
  has: CustomValue | undefined;
  currency: Currency;
  onChange: (next: string | string[] | null) => void;
}) {
  const hint = field.help === '' ? undefined : field.help;
  // A choice no longer offered stays on the list of a record that has it.
  const choices = offeredOptions(
    field,
    Array.isArray(has) ? has : typeof has === 'string' ? [has] : [],
  );
  if (field.type === 'date') {
    return (
      <DateInput
        legend={field.label}
        id={boxId(field)}
        hint={hint}
        value={typeof value === 'string' ? value : null}
        onChange={onChange}
      />
    );
  }
  if (field.type === 'multi_choice') {
    return (
      <CheckboxGroup
        id={boxId(field)}
        legend={field.label}
        hint={hint}
        name={boxId(field)}
        values={Array.isArray(value) ? value : []}
        onValuesChange={onChange}
        options={choices.map((option) => ({ value: option.key, label: option.label }))}
      />
    );
  }
  const text = typeof value === 'string' ? value : '';
  if (field.type === 'choice') {
    return (
      <RadioGroup
        id={boxId(field)}
        legend={field.label}
        hint={hint}
        name={boxId(field)}
        value={text}
        onValueChange={onChange}
        options={[
          ...choices.map((option) => ({ value: option.key, label: option.label })),
          { value: '', label: 'Not recorded' },
        ]}
      />
    );
  }
  if (field.type === 'long_text') {
    return (
      <FormField id={boxId(field)} label={field.label} hint={hint}>
        <Textarea
          value={text}
          maxLength={MAX_CUSTOM_LONG_TEXT}
          rows={5}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
      </FormField>
    );
  }
  if (field.type === 'select' || field.type === 'yes_no') {
    const options =
      field.type === 'yes_no'
        ? [
            { key: 'yes', label: 'Yes' },
            { key: 'no', label: 'No' },
          ]
        : choices;
    return (
      <FormField id={boxId(field)} label={field.label} hint={hint}>
        <Select
          value={text}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        >
          <option value="">Not recorded</option>
          {options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </Select>
      </FormField>
    );
  }
  return (
    <FormField
      id={boxId(field)}
      label={field.label}
      hint={
        field.type === 'money'
          ? (hint ?? `In ${currency}, such as ${moneyExample(currency)}`)
          : hint
      }
    >
      <Input
        value={text}
        type={inputTypes[field.type] ?? 'text'}
        inputMode={field.type === 'number' || field.type === 'money' ? 'decimal' : undefined}
        maxLength={field.type === 'number' || field.type === 'money' ? 30 : MAX_CUSTOM_TEXT}
        autoComplete="off"
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

function FieldsView({
  id,
  initial,
  save,
  canEdit,
  onSaved,
  title,
}: {
  id: string;
  initial: CustomFieldValues;
  save: CustomFieldsPanelProps['save'];
  canEdit: boolean;
  onSaved: CustomFieldsPanelProps['onSaved'];
  title: string;
}) {
  const [current, setCurrent] = useState(initial);
  const opened = useOpened({ updatedAt: initial.updatedAt ?? null });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const { fields, values, currency } = current;

  if (fields.length === 0) return null;

  const editing = draft !== null;
  return (
    <Panel
      title={title}
      actions={
        canEdit && !editing ? (
          <Button
            onClick={() => {
              setNotice('');
              setProblem('');
              setDraft(draftOf(fields, values, currency));
            }}
          >
            Change <span className="sr-only">{title.toLowerCase()}</span>
          </Button>
        ) : undefined
      }
    >
      <SaidNotice>{notice}</SaidNotice>
      {editing ? (
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const change = changeOf(fields, draft, draftOf(fields, values, currency), currency);
            if ('problem' in change) {
              setProblem(change.problem);
              return;
            }
            setBusy(true);
            setProblem('');
            opened((options) => save(id, change.values, options))
              .then((next) => {
                setCurrent(next);
                setDraft(null);
                setNotice('Saved.');
                onSaved?.();
              })
              .catch((error: unknown) => {
                setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
              })
              .finally(() => {
                setBusy(false);
              });
          }}
        >
          {problem !== '' && (
            <p role="alert" className="text-body text-danger">
              {problem}
            </p>
          )}
          {fields.map((field) => (
            <ValueControl
              key={field.key}
              field={field}
              value={draft[field.key] ?? null}
              has={values[field.key]}
              currency={currency}
              onChange={(next) => {
                setDraft({ ...draft, [field.key]: next });
              }}
            />
          ))}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="primary" aria-disabled={busy || undefined}>
              Save
            </Button>
            <Button
              type="button"
              variant="quiet"
              onClick={() => {
                setDraft(null);
                setProblem('');
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(8rem,auto)_1fr]">
          {fields.map((field) => {
            const shown = shownValue(field, values[field.key], currency);
            return (
              <div key={field.key} className="contents">
                <dt className="text-body text-muted">{field.label}</dt>
                <dd
                  className={
                    shown === ''
                      ? 'text-body text-muted'
                      : 'text-body whitespace-pre-line break-words text-ink'
                  }
                >
                  {shown === '' ? 'Not recorded' : shown}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </Panel>
  );
}

/**
 * The funder's own fields on one record, then any figures about it from the
 * funder's warehouse, or nothing when it has neither.
 */
export function CustomFieldsPanel({
  id,
  load,
  save,
  canEdit,
  onSaved,
  title = 'Further details',
}: CustomFieldsPanelProps) {
  const { state } = useLoad(load, id);
  // Quiet while loading or when it fails: the panel is an extra, never a blocker.
  if (state.status !== 'ready') return null;
  return (
    <>
      <FieldsView
        key={id}
        id={id}
        initial={state.value}
        save={save}
        canEdit={canEdit}
        onSaved={onSaved}
        title={title}
      />
      <FiguresPanel groups={state.value.figures} currency={state.value.currency} />
    </>
  );
}
