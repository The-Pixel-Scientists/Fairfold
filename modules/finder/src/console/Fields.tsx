// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The boxes Bid Manager's forms are made of, each with its label, its hint
// and what is wrong with it. `form` finds the problem by the box's id.

import { CurrencyInput, DateInput, FormField, Input, Select, Textarea } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { finderMessages } from '../contracts/index.ts';
import { refuse } from './refuse.ts';

interface Common {
  id: string;
  label: string;
  hint?: string;
  optional?: boolean;
  form: Pick<UseSubmit, 'errorFor'>;
}

const about = ({ id, label, hint, optional, form }: Common) => ({
  id,
  label,
  error: form.errorFor(id),
  ...(hint === undefined ? {} : { hint }),
  ...(optional === undefined ? {} : { optional }),
});

export function TextField({
  value,
  onChange,
  className,
  ...common
}: Common & { value: string; onChange: (value: string) => void; className?: string }) {
  return (
    <FormField {...about(common)}>
      <Input
        value={value}
        autoComplete="off"
        className={className}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

/** A whole number, held as it was typed. */
export function WholeField({
  value,
  onChange,
  ...common
}: Common & { value: string; onChange: (value: string) => void }) {
  return (
    <FormField {...about(common)}>
      <Input
        value={value}
        autoComplete="off"
        inputMode="numeric"
        className="max-w-24"
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

/** The number typed, or one the API refuses beside its box. */
export const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : -1);

/** The same, or null for a box left empty. */
export const wholeOrNone = (text: string) => (text.trim() === '' ? null : whole(text));

export function AreaField({
  value,
  onChange,
  rows = 4,
  ...common
}: Common & { value: string; onChange: (value: string) => void; rows?: number }) {
  return (
    <FormField {...about(common)}>
      <Textarea
        rows={rows}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}

export function SelectField({
  value,
  onChange,
  children,
  className,
  ...common
}: Common & {
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <FormField {...about(common)}>
      <Select
        value={value}
        className={className}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        {children}
      </Select>
    </FormField>
  );
}

/** The options for a list of names. */
export const options = (items: readonly { id: string; name: string | null }[]) =>
  items.map(({ id, name }) => (
    <option key={id} value={id}>
      {name ?? 'A former member'}
    </option>
  ));

export function DayField({
  value,
  onChange,
  label,
  optional = false,
  form,
  ...rest
}: Common & { value: string | null; onChange: (value: string | null) => void }) {
  return (
    <DateInput
      {...rest}
      legend={optional ? `${label} (optional)` : label}
      error={form.errorFor(rest.id)}
      value={value}
      onChange={onChange}
    />
  );
}

/** An amount in minor units, or what was typed where that is not one. */
export type Typed = number | string | null;

export function AmountField({
  value,
  currency,
  onChange,
  ...common
}: Common & { value: Typed; currency: string; onChange: (value: Typed) => void }) {
  return (
    <FormField {...about(common)}>
      <CurrencyInput
        value={typeof value === 'number' ? { amountMinor: value, currency } : value}
        currency={currency}
        onChange={(answer) => {
          onChange(
            typeof answer === 'string'
              ? answer
              : ((answer as { amountMinor: number } | null)?.amountMinor ?? null),
          );
        }}
      />
    </FormField>
  );
}

/** The amounts typed, or a stop with a problem beside each box that does not hold one. */
export function amounts<const K extends string>(
  typed: Readonly<Record<K, Typed>>,
): Record<K, number | null> {
  const wrong = (Object.keys(typed) as K[]).filter((id) => typeof typed[id] === 'string');
  if (wrong.length > 0) {
    refuse(wrong.map((id) => ({ field: `body.${id}`, message: finderMessages.amount })));
  }
  return typed as Record<K, number | null>;
}
