// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, CurrencyInput, DateInput, FormField, Input, Select } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';

import { MAX_OWED_DATES } from '../contracts/index.ts';
import { canSplit, draftDue, instalments, intervals } from './dates.ts';
import type { DraftDue, Interval } from './dates.ts';
import { minorOf } from './owed-parts.tsx';
import { count, pounds } from './words.ts';

/** Works out equal instalments, which can then be changed one by one. */
function Split({
  total,
  currency,
  onSplit,
}: {
  total: number | null;
  currency: string;
  onSplit: (dates: DraftDue[]) => void;
}) {
  const [times, setTimes] = useState('12');
  const [every, setEvery] = useState<Interval>('month');
  const [first, setFirst] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  return (
    <details className="rounded-lg border border-divider px-4 py-2">
      <summary className="min-h-target cursor-pointer content-center text-body font-medium text-ink">
        Split it into equal instalments
      </summary>
      <div className="flex flex-col gap-4 pt-2 pb-3">
        <div className="flex flex-wrap items-start gap-4">
          <FormField id="split-times" label="How many" className="w-28">
            <Input
              value={times}
              inputMode="numeric"
              autoComplete="off"
              onChange={(event) => {
                setTimes(event.currentTarget.value);
              }}
            />
          </FormField>
          <FormField id="split-every" label="How often" className="w-52">
            <Select
              value={every}
              onChange={(event) => {
                setEvery(event.currentTarget.value as Interval);
              }}
            >
              {Object.entries(intervals).map(([key, { label }]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <DateInput
          id="split-first"
          legend="Date of the first"
          value={first ?? ''}
          onChange={setFirst}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => {
              const number = Number(times);
              if (total === null) setProblem('Enter the amount owed first.');
              else if (!canSplit(number)) {
                setProblem(`Split it into from 2 to ${String(MAX_OWED_DATES)}.`);
              } else if (first === null || !/^\d{4}-\d{2}-\d{2}$/.test(first)) {
                setProblem('Enter the date of the first instalment.');
              } else if (total < number) setProblem('That is too many for this amount.');
              else {
                setProblem('');
                onSplit(instalments(total, currency, { times: number, first, every }));
              }
            }}
          >
            Fill in the dates
          </Button>
          <p role="alert" className="text-body font-medium text-danger empty:hidden">
            {problem}
          </p>
        </div>
      </div>
    </details>
  );
}

/** The dates money is due on. One date is for all of it; with more, each has its own amount. */
export function DatesEditor({
  dates,
  onChange,
  total,
  currency,
  form,
}: {
  dates: readonly DraftDue[];
  onChange: (dates: DraftDue[]) => void;
  /** What the dates must add up to, once it is known. */
  total: number | null;
  currency: string;
  form: UseSubmit;
}) {
  const change = (key: string, values: Partial<DraftDue>) => {
    onChange(dates.map((due) => (due.key === key ? { ...due, ...values } : due)));
  };
  const several = dates.length > 1;
  const planned = dates.reduce((sum, due) => sum + (minorOf(due.amount) ?? 0), 0);
  return (
    <div id="dates" tabIndex={-1} className="flex flex-col gap-4">
      {form.errorFor('dates') !== undefined && (
        <p className="text-body font-medium text-danger">{form.errorFor('dates')}</p>
      )}
      <Split
        total={total}
        currency={currency}
        onSplit={(split) => {
          onChange(split);
        }}
      />
      <ol className="flex flex-col gap-4">
        {dates.map((due, at) => {
          const name = (field: string) => `dates.${String(at)}.${field}`;
          const nth = `date ${String(at + 1)}`;
          return (
            <li
              key={due.key}
              className="flex flex-wrap items-start gap-x-6 gap-y-3 border-b border-divider pb-4 last:border-b-0 last:pb-0"
            >
              <DateInput
                id={name('dueOn')}
                legend={several ? `Due on, ${nth}` : 'All of it is due on'}
                value={due.dueOn ?? ''}
                error={form.errorFor(name('dueOn'))}
                onChange={(dueOn) => {
                  change(due.key, { dueOn });
                }}
              />
              {several && (
                <>
                  <FormField
                    id={name('amountMinor')}
                    label={
                      <>
                        Amount<span className="sr-only">, {nth}</span>
                      </>
                    }
                    error={form.errorFor(name('amountMinor'))}
                    className="w-44"
                  >
                    <CurrencyInput
                      value={due.amount}
                      currency={currency}
                      onChange={(amount) => {
                        change(due.key, { amount });
                      }}
                    />
                  </FormField>
                  <Button
                    variant="quiet"
                    className="self-end"
                    onClick={() => {
                      onChange(dates.filter((each) => each.key !== due.key));
                    }}
                  >
                    Remove<span className="sr-only"> {nth}</span>
                  </Button>
                </>
              )}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-4">
        {dates.length < MAX_OWED_DATES && (
          <Button
            onClick={() => {
              // A second date needs the first to say its own amount.
              const kept =
                dates.length === 1 && total !== null
                  ? dates.map((due) => ({ ...due, amount: { amountMinor: total, currency } }))
                  : dates;
              onChange([...kept, draftDue()]);
            }}
          >
            Add a date
          </Button>
        )}
        {several && (
          <p role="status" className="text-body text-muted">
            {total === null || planned === total
              ? `${pounds(planned, currency)} over ${count(dates.length, 'date')}.`
              : planned < total
                ? `${pounds(total - planned, currency)} still to put on a date.`
                : `${pounds(planned - total, currency)} more than is owed.`}
          </p>
        )}
      </div>
    </div>
  );
}
