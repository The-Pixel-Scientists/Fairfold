// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The lines of an expense claim: what each was for, the day, and either how
// many at a rate (such as miles) or what it cost. Staff and the person
// claiming use the same one. The amounts shown for a rate are worked out
// here only to be read; the server works them out again and decides.

import { currencySchema, formatMoney } from '@pixel-scientists/domain/platform';
import type { Currency } from '@pixel-scientists/domain/platform';
import { useId } from 'react';

import { Button } from '../Button.tsx';
import { FormField, Input, Select } from '../FormField.tsx';
import { CurrencyInput } from '../forms/NumberInput.tsx';

/** Something people claim for. `unit` and `rateMinor` go together: a mile at 45p. */
export interface ExpenseKind {
  id: string;
  name: string;
  unit: string;
  rateMinor: number | null;
}

export interface ExpenseLine {
  /** Tells the lines apart on the page. */
  key: string;
  kindId: string;
  spentOn: string;
  detail: string;
  /** How many, as typed, for a kind paid at a rate. */
  quantity: string;
  /** What CurrencyInput holds: money, what was typed when it is not money, or null. */
  amount: unknown;
}

/** An empty line, ready to fill in. */
export const newExpenseLine = (spentOn: string): ExpenseLine => ({
  key: crypto.randomUUID(),
  kindId: '',
  spentOn,
  detail: '',
  quantity: '',
  amount: null,
});

/** The minor units of an amount typed in, or null when it is not one. */
function minorOf(amount: unknown): number | null {
  if (typeof amount !== 'object' || amount === null || !('amountMinor' in amount)) return null;
  return typeof amount.amountMinor === 'number' ? amount.amountMinor : null;
}

const quantityOf = (line: ExpenseLine): number | null => {
  const n = Number(line.quantity.trim());
  return line.quantity.trim() !== '' && Number.isInteger(n) && n > 0 ? n : null;
};

/** What a line comes to in minor units, or null while it is not filled in. */
export function expenseLineAmount(line: ExpenseLine, kinds: readonly ExpenseKind[]): number | null {
  const kind = kinds.find(({ id }) => id === line.kindId);
  if (kind === undefined) return null;
  if (kind.rateMinor === null) return minorOf(line.amount);
  const quantity = quantityOf(line);
  return quantity === null ? null : quantity * kind.rateMinor;
}

/** What is wrong with the lines, by the ids of their boxes; none when they can be sent. */
export function expenseLineProblems(
  lines: readonly ExpenseLine[],
  kinds: readonly ExpenseKind[],
): { field: string; message: string }[] {
  return lines.flatMap((line, index) => {
    const kind = kinds.find(({ id }) => id === line.kindId);
    if (kind === undefined) {
      return [{ field: `items-${String(index)}-kindId`, message: 'Choose what it was for.' }];
    }
    if (line.spentOn === '') {
      return [{ field: `items-${String(index)}-spentOn`, message: 'Enter the day.' }];
    }
    if (kind.rateMinor !== null && quantityOf(line) === null) {
      return [
        {
          field: `items-${String(index)}-quantity`,
          message: `Enter how many, as a whole number, for ${kind.name}.`,
        },
      ];
    }
    if (kind.rateMinor === null && (minorOf(line.amount) ?? 0) < 1) {
      return [
        { field: `items-${String(index)}-amountMinor`, message: `Enter what ${kind.name} cost.` },
      ];
    }
    return [];
  });
}

/** A line already claimed, as the boxes hold it. */
export const expenseLineOf = (
  item: Readonly<{
    kind: Readonly<{ id: string }>;
    spentOn: string;
    detail: string;
    quantity: number | null;
    amountMinor: number;
  }>,
  currency: string,
): ExpenseLine => ({
  ...newExpenseLine(item.spentOn),
  kindId: item.kind.id,
  detail: item.detail,
  quantity: item.quantity === null ? '' : String(item.quantity),
  amount: item.quantity === null ? { amountMinor: item.amountMinor, currency } : null,
});

/** The lines as the API takes them. Call expenseLineProblems first. */
export const expenseItems = (lines: readonly ExpenseLine[], kinds: readonly ExpenseKind[]) =>
  lines.map((line) => {
    const rated = kinds.find(({ id }) => id === line.kindId)?.rateMinor !== null;
    return {
      kindId: line.kindId,
      spentOn: line.spentOn,
      detail: line.detail,
      quantity: rated ? quantityOf(line) : null,
      amountMinor: rated ? null : minorOf(line.amount),
    };
  });

/** The box a refusal such as `body.items.2.spentOn` is about, for `naming`. */
export const expenseField = (field: string): string =>
  field.replace(/^body\./, '').replaceAll('.', '-');

/** The ids of every box, in order, for `useSubmit`. */
export const expenseFields = (lines: readonly ExpenseLine[]): string[] => [
  'items',
  ...lines.flatMap((_, index) =>
    ['kindId', 'spentOn', 'quantity', 'amountMinor', 'detail'].map(
      (name) => `items-${String(index)}-${name}`,
    ),
  ),
];

export interface ExpenseLinesProps {
  lines: readonly ExpenseLine[];
  onChange: (lines: readonly ExpenseLine[]) => void;
  kinds: readonly ExpenseKind[];
  /** An ISO 4217 code. */
  currency: string;
  /** The last day a line can be for, `YYYY-MM-DD`. */
  today: string;
  errorFor: (id: string) => string | undefined;
  /** The most lines a claim takes. */
  max: number;
}

/** The boxes for a claim's lines, with a way to add and take away, and what they come to. */
export function ExpenseLines({
  lines,
  onChange,
  kinds,
  currency,
  today,
  errorFor,
  max,
}: ExpenseLinesProps) {
  const headingId = useId();
  const known = currencySchema.safeParse(currency);
  const code: Currency = known.success ? known.data : 'GBP';
  const say = (amountMinor: number) => formatMoney({ amountMinor, currency: code });
  const change = (key: string, next: Partial<ExpenseLine>) => {
    onChange(lines.map((line) => (line.key === key ? { ...line, ...next } : line)));
  };
  const total = lines.reduce((sum, line) => sum + (expenseLineAmount(line, kinds) ?? 0), 0);
  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-4" id="items" tabIndex={-1}>
        {lines.map((line, index) => {
          const kind = kinds.find(({ id }) => id === line.kindId);
          const box = (name: string) => `items-${String(index)}-${name}`;
          const comesTo = expenseLineAmount(line, kinds);
          return (
            <li key={line.key}>
              <section
                aria-labelledby={`${headingId}-${line.key}`}
                className="flex flex-col gap-4 rounded-lg border border-divider p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 id={`${headingId}-${line.key}`} className="text-body font-semibold text-ink">
                    {`Item ${String(index + 1)}`}
                  </h3>
                  {lines.length > 1 && (
                    <Button
                      onClick={() => {
                        onChange(lines.filter(({ key }) => key !== line.key));
                      }}
                    >
                      Remove <span className="sr-only">{`item ${String(index + 1)}`}</span>
                    </Button>
                  )}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    id={box('kindId')}
                    label="What it was for"
                    error={errorFor(box('kindId'))}
                  >
                    <Select
                      value={line.kindId}
                      onChange={(event) => {
                        change(line.key, { kindId: event.currentTarget.value });
                      }}
                    >
                      <option value="">Choose one</option>
                      {kinds.map((each) => (
                        <option key={each.id} value={each.id}>
                          {each.rateMinor === null
                            ? each.name
                            : `${each.name} (${say(each.rateMinor)} a ${each.unit})`}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField id={box('spentOn')} label="Day" error={errorFor(box('spentOn'))}>
                    <Input
                      type="date"
                      max={today}
                      value={line.spentOn}
                      onChange={(event) => {
                        change(line.key, { spentOn: event.currentTarget.value });
                      }}
                    />
                  </FormField>
                  {kind !== undefined && kind.rateMinor !== null && (
                    <FormField
                      id={box('quantity')}
                      label={`How many (${kind.unit})`}
                      hint={comesTo === null ? undefined : `Comes to ${say(comesTo)}.`}
                      error={errorFor(box('quantity'))}
                    >
                      <Input
                        inputMode="numeric"
                        autoComplete="off"
                        className="max-w-32"
                        value={line.quantity}
                        onChange={(event) => {
                          change(line.key, { quantity: event.currentTarget.value });
                        }}
                      />
                    </FormField>
                  )}
                  {kind !== undefined && kind.rateMinor === null && (
                    <FormField
                      id={box('amountMinor')}
                      label="What it cost"
                      error={errorFor(box('amountMinor'))}
                    >
                      <CurrencyInput
                        value={line.amount}
                        currency={code}
                        onChange={(amount) => {
                          change(line.key, { amount });
                        }}
                      />
                    </FormField>
                  )}
                </div>
                <FormField
                  id={box('detail')}
                  label="Details (optional)"
                  hint="Such as where from and to."
                  error={errorFor(box('detail'))}
                >
                  <Input
                    autoComplete="off"
                    maxLength={200}
                    value={line.detail}
                    onChange={(event) => {
                      change(line.key, { detail: event.currentTarget.value });
                    }}
                  />
                </FormField>
              </section>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-4">
        {lines.length < max && (
          <Button
            onClick={() => {
              onChange([...lines, newExpenseLine(lines.at(-1)?.spentOn ?? today)]);
            }}
          >
            Add another item
          </Button>
        )}
        <p role="status" className="text-body font-semibold text-ink tabular-nums">
          {`Total: ${say(total)}`}
        </p>
      </div>
    </div>
  );
}
