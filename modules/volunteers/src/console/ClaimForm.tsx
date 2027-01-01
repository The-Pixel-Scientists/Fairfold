// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  ErrorSummary,
  expenseField,
  expenseFields,
  expenseItems,
  expenseLineOf,
  expenseLineProblems,
  ExpenseLines,
  newExpenseLine,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { ExpenseLine } from '@pixel-scientists/ui';
import { AreaField, chosen, naming, refuseFields, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { changeExpenseClaim, makeExpenseClaim, MAX_CLAIM_ITEMS } from '../contracts/index.ts';
import type { Claim, Settings } from '../contracts/index.ts';
import { VolunteerField } from './VolunteerPicker.tsx';
import type { ChosenVolunteer } from './VolunteerPicker.tsx';

/** Claims for a volunteer or, given a claim, changes its lines before it is checked. */
export function ClaimForm({
  claim,
  settings,
  onSaved,
  onCancel,
}: {
  claim?: Claim;
  settings: Settings;
  onSaved: (claim: Claim) => void;
  onCancel: () => void;
}) {
  const today = todayIn(useTenantTimeZone());
  const kinds = settings.lists.filter(({ list }) => list === 'expense_kind');
  const currency = claim?.currency ?? settings.currency;
  const [volunteer, setVolunteer] = useState<ChosenVolunteer | null>(null);
  const [lines, setLines] = useState<readonly ExpenseLine[]>(() =>
    claim === undefined
      ? [newExpenseLine(today)]
      : claim.lines.map((line) => expenseLineOf(line, currency)),
  );
  const [note, setNote] = useState(claim?.note ?? '');
  const opened = useOpened(claim);
  const form = useSubmit(
    ['volunteerId', ...expenseFields(lines), 'note'],
    naming(expenseField, async () => {
      if (claim === undefined) {
        chosen('volunteerId', volunteer?.id ?? '', 'Choose a volunteer.');
      }
      refuseFields(expenseLineProblems(lines, kinds));
      const body = { note, items: expenseItems(lines, kinds) };
      onSaved(
        claim === undefined
          ? await call(makeExpenseClaim, { body: { ...body, volunteerId: volunteer?.id ?? '' } })
          : await opened((options) =>
              call(changeExpenseClaim, { params: { claimId: claim.id }, body }, options),
            ),
      );
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {claim === undefined && (
        <VolunteerField
          volunteer={volunteer}
          onChange={setVolunteer}
          error={form.errorFor('volunteerId')}
        />
      )}
      <ExpenseLines
        lines={lines}
        onChange={setLines}
        kinds={kinds}
        currency={currency}
        today={today}
        errorFor={form.errorFor}
        max={MAX_CLAIM_ITEMS}
      />
      <AreaField
        form={form}
        id="note"
        label="Note (optional)"
        rows={3}
        value={note}
        onChange={setNote}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {claim === undefined ? 'Make claim' : 'Save changes'}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
