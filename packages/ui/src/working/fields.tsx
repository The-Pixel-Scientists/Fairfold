// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The fields a tool's own forms are made of. Each shows its own problem
// beside it, from the form it is in.

import { ProblemError } from '@pixel-scientists/domain/api';
import type { ReactNode } from 'react';

import type { UseSubmit } from '../auth/useSubmit.ts';
import { Button } from '../Button.tsx';
import { FormField, Input, Select, Textarea } from '../FormField.tsx';
import { CurrencyInput } from '../forms/NumberInput.tsx';
import { DateInput } from '../forms/DateInput.tsx';
import { Link } from '../router/index.ts';

interface FieldProps {
  form: Pick<UseSubmit, 'errorFor'>;
  id: string;
  label: string;
  hint?: ReactNode;
  optional?: boolean;
}

/** One line, or a box of `rows` lines. */
export function TextField({
  form,
  id,
  label,
  hint,
  optional = false,
  value,
  onChange,
  rows,
  className,
  numeric = false,
}: FieldProps & {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  className?: string;
  /** Shows a phone's number pad. */
  numeric?: boolean;
}) {
  return (
    <FormField id={id} label={label} hint={hint} optional={optional} error={form.errorFor(id)}>
      {rows === undefined ? (
        <Input
          value={value}
          autoComplete="off"
          {...(numeric ? { inputMode: 'numeric' as const } : {})}
          {...(className === undefined ? {} : { className })}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
      ) : (
        <Textarea
          rows={rows}
          value={value}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
      )}
    </FormField>
  );
}

/** One entry of a list to choose from. */
export interface FieldChoice {
  value: string;
  label: string;
}

/** One of a list. `none` is the words for leaving it empty, where it may be. */
export function ChoiceField({
  form,
  id,
  label,
  hint,
  optional = false,
  value,
  onChange,
  options,
  none,
}: FieldProps & {
  value: string;
  onChange: (value: string) => void;
  options: readonly FieldChoice[];
  none?: string;
}) {
  return (
    <FormField id={id} label={label} hint={hint} optional={optional} error={form.errorFor(id)}>
      <Select
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        {none !== undefined && <option value="">{none}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

export function DateField({
  form,
  id,
  label,
  hint,
  optional = false,
  value,
  onChange,
}: FieldProps & { value: string | null; onChange: (value: string | null) => void }) {
  return (
    <DateInput
      id={id}
      legend={optional ? `${label} (optional)` : label}
      hint={hint}
      value={value ?? ''}
      onChange={onChange}
      error={form.errorFor(id)}
    />
  );
}

/** An amount in a currency. `value` is what CurrencyInput gives: read it with `minorOf`. */
export function AmountField({
  form,
  id,
  label,
  hint,
  value,
  onChange,
  currency,
}: Omit<FieldProps, 'optional'> & {
  value: unknown;
  onChange: (value: unknown) => void;
  currency: string;
}) {
  return (
    <FormField id={id} label={label} hint={hint} error={form.errorFor(id)}>
      <CurrencyInput value={value} onChange={onChange} currency={currency} />
    </FormField>
  );
}

/** What CurrencyInput gives for an amount it could read, in minor units, or null for anything else. */
export const minorOf = (answer: unknown): number | null =>
  typeof answer === 'object' && answer !== null && 'amountMinor' in answer
    ? Number(answer.amountMinor)
    : null;

/** An amount a form opens with. */
export const amountOf = (amountMinor: number | undefined | null, currency: string): unknown =>
  amountMinor === undefined || amountMinor === null ? null : { amountMinor, currency };

/** Refuses the form with one message beside one field. */
export function refuse(field: string, message: string): never {
  throw new ProblemError(400, message, { errors: [{ field, message }] });
}

/** A whole number typed into a box, or null for an empty one. Anything else is refused beside the field. */
export function wholeOf(field: string, typed: string, message: string): number | null {
  const text = typed.trim();
  if (text === '') return null;
  return /^\d{1,9}$/.test(text) ? Number(text) : refuse(field, message);
}

/** Null for a box left empty. */
export const orNull = (typed: string): string | null => (typed.trim() === '' ? null : typed);

/** A word an organisation chose for itself, which it archives and never removes. */
export interface ChosenWord {
  readonly key: string;
  readonly label: string;
}

/** A new word's key, made from its label and unlike any other: `site_visit`, `site_visit_2`. */
export function keyFor(label: string, taken: readonly string[]): string {
  const words = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 34);
  const base = words.length < 2 ? 'entry' : words;
  let key = base;
  for (let n = 2; taken.includes(key); n += 1) key = `${base}_${String(n)}`;
  return key;
}

/** The words to choose from: those in use, and the one a record already has even once it is archived. */
export function wordChoices(
  words: readonly (ChosenWord & { readonly archived: boolean })[],
  current: ChosenWord | null = null,
): FieldChoice[] {
  const open = words
    .filter((word) => !word.archived)
    .map((word) => ({ value: word.key, label: word.label }));
  return current === null || open.some((word) => word.value === current.key)
    ? open
    : [...open, { value: current.key, label: current.label }];
}

/** A page's form's buttons. */
export function FormButtons({
  submit,
  form,
  cancel,
}: {
  submit: string;
  form: Pick<UseSubmit, 'pending'>;
  cancel: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
        {submit}
      </Button>
      <Link to={cancel}>Cancel</Link>
    </div>
  );
}
