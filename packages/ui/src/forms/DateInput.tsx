// SPDX-License-Identifier: AGPL-3.0-or-later

import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';

import { FieldGroup } from '../FieldGroup.tsx';
import { FormField, Input } from '../FormField.tsx';
import { cx } from '../cx.ts';
import { dateAnswer, dateParts, isIsoDate } from './dates.ts';
import type { DateParts } from './dates.ts';
import { useDraft } from './useDraft.ts';

export interface DateInputProps {
  /** The question, which names the picker or the group of boxes. */
  legend: ReactNode;
  /** The id of the picker or the day box; the month and year boxes add `-month` and `-year`. */
  id: string;
  hint?: ReactNode;
  /** A date the question takes, such as 2027-03-27, to show how to write one in the boxes. */
  example?: string | undefined;
  error?: ReactNode;
  /** The date as 2027-03-27, or what was typed when it is not a real date. */
  value: unknown;
  onChange: (answer: string | null) => void;
}

const BOXES = [
  { part: 'day', label: 'Day', suffix: '', width: 'w-16' },
  { part: 'month', label: 'Month', suffix: '-month', width: 'w-16' },
  { part: 'year', label: 'Year', suffix: '-year', width: 'w-24' },
] as const;

/** How dates are asked for: three boxes, or the browser's own date picker. */
export type DateEntry = 'boxes' | 'picker';

const DateEntryContext = createContext<DateEntry>('boxes');

/**
 * Sets how every DateInput inside asks for its date. The console asks for the
 * picker: staff enter many dates, most of them near today, and one control in
 * every form means nothing to learn twice (#420). The portal keeps the boxes.
 */
export function DateEntryProvider({ entry, children }: { entry: DateEntry; children: ReactNode }) {
  return <DateEntryContext value={entry}>{children}</DateEntryContext>;
}

/** A date, asked for the way the app asks for all of them: see DateEntryProvider. */
export function DateInput(props: DateInputProps) {
  return useContext(DateEntryContext) === 'picker' ? (
    <DatePicker {...props} />
  ) : (
    <DateBoxes {...props} />
  );
}

function DatePicker({ legend, id, hint, error, value, onChange }: DateInputProps) {
  return (
    <FormField id={id} label={legend} hint={hint} error={error}>
      <Input
        type="date"
        className="max-w-44"
        value={typeof value === 'string' && isIsoDate(value) ? value : ''}
        onChange={(event) => {
          const picked = event.currentTarget.value;
          onChange(picked === '' ? null : picked);
        }}
      />
    </FormField>
  );
}

/**
 * A date in three boxes, for day, month and year. For someone filling in a
 * form once, it is easier to get right than a calendar picker, and it works
 * the same with every screen reader. An applicant's form always asks this
 * way, wherever it is shown.
 */
export function DateBoxes({
  legend,
  id,
  hint,
  example = '2027-03-27',
  error,
  value,
  onChange,
}: DateInputProps) {
  const shown = dateParts(example);
  const [parts, setDraft] = useDraft<DateParts>(value, dateParts);

  function change(part: keyof DateParts, typed: string) {
    const next = { ...parts, [part]: typed };
    const answer = dateAnswer(next);
    setDraft(next, answer);
    onChange(answer);
  }

  return (
    <FieldGroup
      legend={legend}
      id={id}
      error={error}
      hint={
        <>
          {hint !== undefined && <span className="block">{hint}</span>}
          <span className="block">{`For example, ${shown.day} ${shown.month} ${shown.year}`}</span>
        </>
      }
    >
      <div className="flex flex-wrap gap-3">
        {BOXES.map(({ part, label, suffix, width }) => (
          <div key={part} className={cx('flex flex-col gap-field-gap', width)}>
            <label htmlFor={`${id}${suffix}`} className="text-body text-ink">
              {label}
            </label>
            <Input
              id={`${id}${suffix}`}
              value={parts[part]}
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={error === undefined ? undefined : true}
              onChange={(event) => {
                change(part, event.currentTarget.value);
              }}
            />
          </div>
        ))}
      </div>
    </FieldGroup>
  );
}
