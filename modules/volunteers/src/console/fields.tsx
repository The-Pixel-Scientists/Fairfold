// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Labelled boxes the section's forms share. Each takes the form, so its
// error shows under the box the API or the page named.

import { FormField, Input, Select, Textarea } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

interface FieldProps {
  form: Pick<UseSubmit, 'errorFor'>;
  id: string;
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (value: string) => void;
}

const about = ({ form, id, label, hint }: FieldProps) => ({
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
  type?: 'text' | 'date' | 'time' | 'datetime-local' | 'number';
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

/** Records with an id and a name, as the options of a drop-down. */
export const named = (items: readonly Readonly<{ id: string; name: string }>[]) =>
  items.map(({ id, name }) => ({ value: id, label: name }));

export const titled = (items: readonly Readonly<{ id: string; title: string }>[]) =>
  items.map(({ id, title }) => ({ value: id, label: title }));
