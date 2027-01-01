// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Recording what was paid, giving some back, writing off what will not be,
// and changing what was asked. A payment is never edited: a mistake is
// taken back by an entry of its own, so the account always adds up.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import { Checkbox, useSubmit, useTenantTimeZone } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import {
  ChoiceField,
  chosen,
  counted,
  FormDialog,
  inCurrency,
  minorOf,
  money,
  MoneyField,
  named,
  naming,
  refuseFields,
  TextField,
  topField,
  useOpened,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  changeMembershipCharge,
  membershipMessages,
  payMembershipCharges,
  recordMembershipPayment,
  refundMembershipCharge,
  writeOffMembershipCharges,
} from '../contracts/index.ts';
import type { Charge, MemberChoices } from '../contracts/index.ts';

const amounts = (n: number) => counted(n, 'amount', 'amounts');

/** An amount that must be there, in minor units, or a refusal beside its box. */
function needed(field: string, value: unknown): number {
  const amount = minorOf(field, value, membershipMessages.money);
  if (amount === null) refuseFields([{ field, message: membershipMessages.money }]);
  return amount ?? 0;
}

function usePaid() {
  const today = todayIn(useTenantTimeZone());
  const [paid, setPaid] = useState({ paidOn: today, methodId: '', reference: '' });
  return {
    today,
    paid,
    setPaid,
    body: { ...paid, methodId: paid.methodId === '' ? null : paid.methodId },
  };
}

/** The day, how, and what finds it on the bank statement. */
function PaidFields({
  form,
  choices,
  day,
  held: { today, paid, setPaid },
}: {
  form: Pick<UseSubmit, 'errorFor'>;
  choices: MemberChoices;
  /** What the day is called, such as "Paid on". */
  day: string;
  held: ReturnType<typeof usePaid>;
}) {
  return (
    <>
      <TextField
        form={form}
        id="paidOn"
        type="date"
        label={day}
        max={today}
        value={paid.paidOn}
        onChange={(paidOn) => {
          setPaid({ ...paid, paidOn });
        }}
      />
      <ChoiceField
        form={form}
        id="methodId"
        label="How (optional)"
        none="Not said"
        value={paid.methodId}
        onChange={(methodId) => {
          setPaid({ ...paid, methodId });
        }}
        options={named(choices.paymentMethods)}
      />
      <TextField
        form={form}
        id="reference"
        label="Reference (optional)"
        hint="What finds it on the bank statement. Never a card number."
        value={paid.reference}
        onChange={(reference) => {
          setPaid({ ...paid, reference });
        }}
      />
    </>
  );
}

const PAID_FIELDS = ['paidOn', 'methodId', 'reference'];

interface SeveralProps {
  chargeIds: readonly string[];
  /** What the amounts come to, in words. */
  total: string;
  choices: MemberChoices;
  onSaved: (words: string) => void;
  onClose: () => void;
}

/** Records several amounts as paid in full on one day, such as from one bank statement. */
export function PayAllDialog({ chargeIds, total, choices, onSaved, onClose }: SeveralProps) {
  const held = usePaid();
  const form = useSubmit(
    PAID_FIELDS,
    naming(topField, async () => {
      const { done, skipped } = await call(payMembershipCharges, {
        body: { chargeIds: [...chargeIds], ...held.body },
      });
      onSaved(
        `${amounts(done)} recorded as paid.${skipped === 0 ? '' : ` ${counted(skipped, 'was', 'were')} settled already.`}`,
      );
    }),
  );
  return (
    <FormDialog
      title={`Record ${amounts(chargeIds.length)} as paid?`}
      description={`Each in full, ${total} together.`}
      submit="Record as paid"
      form={form}
      onClose={onClose}
    >
      <PaidFields form={form} choices={choices} day="Paid on" held={held} />
    </FormDialog>
  );
}

export function WriteOffDialog({ chargeIds, total, choices, onSaved, onClose }: SeveralProps) {
  const [reasonId, setReasonId] = useState('');
  const [countsAsPaid, setCountsAsPaid] = useState(false);
  const form = useSubmit(
    ['reasonId'],
    naming(topField, async () => {
      const { done, skipped } = await call(writeOffMembershipCharges, {
        body: {
          chargeIds: [...chargeIds],
          reasonId: chosen('reasonId', reasonId, 'Choose a reason.'),
          countsAsPaid,
        },
      });
      onSaved(
        `${amounts(done)} written off.${skipped === 0 ? '' : ` ${counted(skipped, 'was', 'were')} settled already.`}`,
      );
    }),
  );
  return (
    <FormDialog
      title={`Write off ${amounts(chargeIds.length)}?`}
      description={`You stop asking for ${total}. The figures count it as written off, not paid.`}
      submit="Write off"
      tone="danger"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="reasonId"
        label="Why"
        value={reasonId}
        onChange={setReasonId}
        options={named(choices.writeOffReasons)}
      />
      <Checkbox
        label="They still get the membership it was for, as when a fee is waived"
        checked={countsAsPaid}
        onCheckedChange={setCountsAsPaid}
      />
    </FormDialog>
  );
}

interface OneProps {
  charge: Charge;
  choices: MemberChoices;
  onSaved: (charge: Charge) => void;
  onClose: () => void;
}

export function PaymentDialog({
  charge,
  choices,
  back,
  onSaved,
  onClose,
}: OneProps & {
  /** Whether the money goes back to the member. */
  back: boolean;
}) {
  const held = usePaid();
  const most = back ? charge.paidMinor : charge.owedMinor;
  const [amount, setAmount] = useState(inCurrency(most, charge.currency));
  const form = useSubmit(
    ['amountMinor', ...PAID_FIELDS],
    naming(topField, async () => {
      onSaved(
        await call(back ? refundMembershipCharge : recordMembershipPayment, {
          params: { chargeId: charge.id },
          body: { amountMinor: needed('amountMinor', amount), ...held.body },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title={back ? 'Record a refund' : 'Record a payment'}
      description={
        back
          ? 'Fairfold does not move the money. Send it back first, then record it here.'
          : `${money(most, charge.currency)} is still to pay. Less than that leaves the rest owed.`
      }
      submit="Record it"
      form={form}
      onClose={onClose}
    >
      <MoneyField
        form={form}
        id="amountMinor"
        label={back ? 'Amount given back' : 'Amount paid'}
        currency={charge.currency}
        value={amount}
        onChange={setAmount}
      />
      <PaidFields
        form={form}
        choices={choices}
        day={back ? 'Given back on' : 'Paid on'}
        held={held}
      />
    </FormDialog>
  );
}

export function ChangeDialog({ charge, onSaved, onClose }: Omit<OneProps, 'choices'>) {
  const [words, setWords] = useState(charge.words);
  const [amount, setAmount] = useState(inCurrency(charge.amountMinor, charge.currency));
  const [dueOn, setDueOn] = useState(charge.dueOn);
  const opened = useOpened(charge);
  const form = useSubmit(
    ['words', 'amountMinor', 'dueOn'],
    naming(topField, async () => {
      onSaved(
        await opened((options) =>
          call(
            changeMembershipCharge,
            {
              params: { chargeId: charge.id },
              body: { words, amountMinor: needed('amountMinor', amount), dueOn },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog
      title="Change what was asked"
      description="Such as a discount, or longer to pay. The history keeps what it was."
      submit="Save"
      form={form}
      onClose={onClose}
    >
      <TextField form={form} id="words" label="What it is for" value={words} onChange={setWords} />
      <MoneyField
        form={form}
        id="amountMinor"
        label="Amount"
        currency={charge.currency}
        value={amount}
        onChange={setAmount}
      />
      <TextField form={form} id="dueOn" type="date" label="Due" value={dueOn} onChange={setDueOn} />
    </FormDialog>
  );
}
