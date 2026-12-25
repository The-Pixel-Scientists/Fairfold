// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Labelled boxes the section's forms share. Each takes the form, so its
// error shows under the box the API or the page named.

import { CurrencyInput, FormField, Input, Select, Textarea } from '../index.ts';
import type { UseSubmit } from '../index.ts';
import type { ReactNode } from 'react';

import { refuseFields } from './problems.ts';

interface FieldProps {
  form: Pick<UseSubmit, 'errorFor'>;
  id: string;
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (value: string) => void;
}

const about = ({ form, id, label, hint }: Omit<FieldProps, 'value' | 'onChange'>) => ({
  id,
  label,
  error: form.errorFor(id),
  ...(hint === undefined ? {} : { hint }),
});

/** One line of text, a day, a time or a whole number. */
export function TextField({
  type = 'text',
  className,
  max,
  ...field
}: FieldProps & {
  type?: 'text' | 'email' | 'date' | 'time' | 'datetime-local' | 'number';
  className?: string;
  max?: string;
}) {
  return (
    <FormField {...about(field)}>
      <Input
        type={type === 'number' ? 'text' : type}
        {...(type === 'number' ? { inputMode: 'numeric' as const } : {})}
        {...(max === undefined ? {} : { max })}
        className={className ?? (type === 'number' ? 'max-w-32' : undefined)}
        autoComplete="off"
        value={field.value}
        onChange={(event) => {
          field.onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

export function AreaField({ rows = 4, ...field }: FieldProps & { rows?: number }) {
  return (
    <FormField {...about(field)}>
      <Textarea
        rows={rows}
        value={field.value}
        onChange={(event) => {
          field.onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

export function ChoiceField({
  options,
  none = 'Choose one',
  ...field
}: FieldProps & {
  options: readonly Readonly<{ value: string; label: string }>[];
  /** The empty choice, such as "No form", or null for none. */
  none?: string | null;
}) {
  return (
    <FormField {...about(field)}>
      <Select
        value={field.value}
        onChange={(event) => {
          field.onChange(event.currentTarget.value);
        }}
      >
        {none !== null && <option value="">{none}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

type Named = Readonly<{ id: string; name: string }>;

/**
 * Records with an id and a name, as the options of a drop-down. `held` is what
 * the record being changed has now: it stays on the list when nobody else can
 * choose it any more, such as a colleague who has left, so the box shows it
 * and it can be taken off.
 */
export const named = (items: readonly Named[], held?: Named | null) =>
  (held && !items.some(({ id }) => id === held.id) ? [...items, held] : items).map(
    ({ id, name }) => ({ value: id, label: name }),
  );

export const titled = (items: readonly Readonly<{ id: string; title: string }>[]) =>
  items.map(({ id, title }) => ({ value: id, label: title }));

/** An amount as a money box holds it, or an empty box. */
export const inCurrency = (amountMinor: number | null | undefined, currency: string): unknown =>
  typeof amountMinor === 'number' ? { amountMinor, currency } : null;

/** What a money box holds as minor units, or null when it is empty. Words that are not an amount are refused beside it. */
export function minorOf(field: string, value: unknown, message: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object' && 'amountMinor' in value) return Number(value.amountMinor);
  refuseFields([{ field, message }]);
  return null;
}

/** An amount in the tool's currency. Hold what it gives as it is, and read it with `minorOf`. */
export function MoneyField({
  currency,
  value,
  onChange,
  ...field
}: Omit<FieldProps, 'value' | 'onChange'> & {
  currency: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  return (
    <FormField {...about(field)}>
      <CurrencyInput currency={currency} value={value} onChange={onChange} />
    </FormField>
  );
}
