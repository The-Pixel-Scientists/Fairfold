// SPDX-License-Identifier: AGPL-3.0-or-later

import { CurrencyInput, FormDialog, FormField, Textarea, useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { ProblemError } from '@pixel-scientists/domain/api';
import { useState } from 'react';

import { fundsMessages } from '../contracts/index.ts';
import type { FundBudgets, Period } from '../contracts/index.ts';
import { setBudget } from './loaders.ts';
import { money } from './words.ts';

/** What CurrencyInput gives for an amount it could read, in minor units, or null for anything else. */
export const minorOf = (answer: unknown): number | null =>
  typeof answer === 'object' && answer !== null && 'amountMinor' in answer
    ? Number(answer.amountMinor)
    : null;

/** Refuses the form with one message beside one field. */
export function refuse(field: string, message: string): never {
  throw new ProblemError(400, message, { errors: [{ field, message }] });
}

/** Sets or changes one fund's budget for one period. */
export function BudgetDialog({
  fund,
  period,
  setMinor,
  movedMinor,
  note: savedNote,
  updatedAt,
  onClose,
  onSaved,
}: {
  fund: { id: string; name: string; currency: string };
  period: Period;
  setMinor: number | null;
  movedMinor: number;
  note: string;
  updatedAt: string;
  onClose: () => void;
  onSaved: (budgets: FundBudgets) => void;
}) {
  const [amount, setAmount] = useState<unknown>(
    setMinor === null ? null : { amountMinor: setMinor, currency: fund.currency },
  );
  const [note, setNote] = useState(savedNote);
  const opened = useOpened({ updatedAt });
  const form = useSubmit(['amountMinor', 'note'], async () => {
    const amountMinor = minorOf(amount) ?? refuse('amountMinor', fundsMessages.budgetAmount);
    onSaved(
      await opened((options) => setBudget(fund.id, period.id, { amountMinor, note }, options)),
    );
  });
  return (
    <FormDialog
      title={`Budget for ${fund.name}, ${period.name}`}
      description="What this fund plans to spend in the period. To move money from another budget, with approval, ask for a move instead."
      submit="Save budget"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="amountMinor"
        label="Budget"
        hint={
          movedMinor === 0
            ? 'Enter 0 if nothing is to be spent.'
            : `Before moves. Approved moves then ${
                movedMinor > 0 ? 'add' : 'take off'
              } ${money(Math.abs(movedMinor), fund.currency)}.`
        }
        error={form.errorFor('amountMinor')}
      >
        <CurrencyInput value={amount} onChange={setAmount} currency={fund.currency} />
      </FormField>
      <FormField
        id="note"
        label="Note"
        optional
        hint="Such as who agreed it and when."
        error={form.errorFor('note')}
      >
        <Textarea
          rows={3}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}
