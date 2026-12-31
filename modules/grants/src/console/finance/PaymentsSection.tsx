// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  asProblem,
  Button,
  CurrencyInput,
  DataTable,
  DateInput,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  Panel,
  Select,
  Stats,
  Tag,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
  SaidNotice,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened, type OpenedAt } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import {
  MAX_PAYMENTS,
  paymentBases,
  paymentBasisSchema,
  sentStatuses,
} from '../../contracts/index.ts';
import type { Payment, PaymentSchedule } from '../../contracts/index.ts';
import { EndsSignatures } from '../agreements/Signatures.tsx';
import { formatDate } from '../assessment/words.ts';
import { naming } from '../programme/problems.ts';
import {
  PAYMENT_BOXES,
  paymentBox,
  paymentBoxFor,
  paymentDraftsOf,
  paymentsBody,
  pounds,
} from './drafts.ts';
import type { PaymentDraft } from './drafts.ts';
import { loadPayments, savePayments, sendToPayments, takeBackFromPayments } from './loaders.ts';

/** Why an instalment is not sent to Payments yet. */
const heldWords = {
  withdrawn: 'Not to be sent: the offer was withdrawn',
  release: 'Held until the decision is released',
  agreement: 'Held until the agreement is accepted',
  conditions: 'Held until its conditions are met',
} as const;

const columnsIn = (currency: string): readonly Column<Payment>[] => [
  { key: 'due', header: 'Due', rowHeader: true, cell: (payment) => formatDate(payment.dueOn) },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (payment) => pounds(payment.amountMinor, currency),
  },
  {
    key: 'basis',
    header: 'Basis',
    cell: (payment) => (
      <span className="flex flex-col items-start gap-1">
        <Tag tone={payment.basis === 'liability' ? 'info' : 'warning'}>
          {paymentBases[payment.basis]}
        </Tag>
        {payment.condition !== '' && (
          <span className="min-w-32 text-sm whitespace-normal text-muted">{payment.condition}</span>
        )}
      </span>
    ),
  },
  {
    key: 'paid',
    header: 'Paid',
    cell: (payment) => (
      <span className="flex flex-col items-start gap-1">
        {payment.paidOn === null ? 'Not yet' : formatDate(payment.paidOn)}
        {payment.held !== null && <Tag tone="warning">{heldWords[payment.held]}</Tag>}
        {payment.sent !== null && payment.sent.status !== 'paid' && (
          <Tag tone={payment.sent.status === 'cancelled' ? 'warning' : 'info'}>
            {sentStatuses[payment.sent.status]}
          </Tag>
        )}
      </span>
    ),
  },
];

export interface ScheduleEditorProps {
  schedule: PaymentSchedule;
  /** Saves the instalments as drafted; throws the problems to show. */
  save: (drafts: readonly PaymentDraft[]) => Promise<void>;
  onCancel: () => void;
  /** The save button's words. */
  submit: string;
  /** Boxes above the instalments, such as a variation's reason, given each box's problem; and their ids. */
  lead?: (errorFor: (box: string) => string | undefined) => ReactNode;
  leadBoxes?: readonly string[];
  /** Names the box of a problem the API names by its field. */
  rename?: (field: string) => string;
}

/**
 * Whether a payment's paid date is given by hand. While Payments is on it
 * comes from the run that paid it (ADR 0052), so the box is there only for
 * one that has a date already, or that was due before Payments was switched on.
 */
const takesPaidDate = (
  { paymentsOn, paymentsSince }: PaymentSchedule,
  { dueOn, paidOn }: PaymentDraft,
  stored: Payment | undefined,
): boolean =>
  !paymentsOn ||
  paidOn !== null ||
  (stored?.paidOn ?? null) !== null ||
  (dueOn !== null && dueOn < (paymentsSince ?? ''));

/** A payment schedule as a form: each instalment's due date, amount, basis and paid date. */
export function ScheduleEditor({
  schedule,
  save,
  onCancel,
  submit,
  lead,
  leadBoxes = [],
  rename = paymentBoxFor,
}: ScheduleEditorProps) {
  const [drafts, setDrafts] = useState(() => paymentDraftsOf(schedule.payments, schedule.currency));
  const nextKey = useRef(0);
  const form = useSubmit(
    [
      ...leadBoxes,
      ...drafts.flatMap((_, index) => PAYMENT_BOXES.map((box) => paymentBox(index, box))),
      'add-payment',
    ],
    naming(rename, () => save(drafts)),
  );

  function edit(key: string, patch: Partial<PaymentDraft>) {
    setDrafts((current) =>
      current.map((payment) => (payment.key === key ? { ...payment, ...patch } : payment)),
    );
  }

  function add() {
    if (drafts.length >= MAX_PAYMENTS) return;
    nextKey.current += 1;
    setDrafts([
      ...drafts,
      {
        key: `new-${String(nextKey.current)}`,
        dueOn: null,
        amountMinor: null,
        basis: 'liability',
        condition: '',
        paidOn: null,
      },
    ]);
  }

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {lead !== undefined && <div className="flex flex-col gap-4">{lead(form.errorFor)}</div>}
      {drafts.length === 0 ? (
        <p className="text-body text-muted">No payments yet. Add one for each instalment.</p>
      ) : (
        <ol role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
          {drafts.map((payment, index) => {
            const which = `payment ${String(index + 1)}`;
            const sent = schedule.payments.find((other) => other.id === payment.id);
            if (payment.sent === true && sent !== undefined) {
              return (
                <li key={payment.key} className="flex flex-col gap-1 py-4">
                  <h3 className="text-body font-semibold text-ink">Payment {index + 1}</h3>
                  <p className="text-body text-ink">
                    {pounds(sent.amountMinor, schedule.currency)} due {formatDate(sent.dueOn)}
                  </p>
                  <p className="text-sm text-muted">
                    This payment is with Payments, so it cannot be changed or removed here. Take it
                    back first.
                  </p>
                </li>
              );
            }
            return (
              <li key={payment.key} className="flex flex-col gap-3 py-4">
                <h3 className="text-body font-semibold text-ink">Payment {index + 1}</h3>
                <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                  <DateInput
                    legend={
                      <>
                        Due on<span className="sr-only"> for {which}</span>
                      </>
                    }
                    id={paymentBox(index, 'dueOn')}
                    value={payment.dueOn ?? ''}
                    error={form.errorFor(paymentBox(index, 'dueOn'))}
                    onChange={(answer) => {
                      edit(payment.key, { dueOn: answer || null });
                    }}
                  />
                  <FormField
                    id={paymentBox(index, 'amountMinor')}
                    label={
                      <>
                        Amount<span className="sr-only"> for {which}</span>
                      </>
                    }
                    error={form.errorFor(paymentBox(index, 'amountMinor'))}
                    className="w-44"
                  >
                    <CurrencyInput
                      currency={schedule.currency}
                      value={payment.amountMinor}
                      onChange={(answer) => {
                        edit(payment.key, { amountMinor: answer });
                      }}
                    />
                  </FormField>
                  <FormField
                    id={paymentBox(index, 'basis')}
                    label={
                      <>
                        Basis<span className="sr-only"> for {which}</span>
                      </>
                    }
                    error={form.errorFor(paymentBox(index, 'basis'))}
                    className="w-44"
                  >
                    <Select
                      value={payment.basis}
                      onChange={(event) => {
                        const basis = paymentBasisSchema.safeParse(event.currentTarget.value);
                        if (basis.success) edit(payment.key, { basis: basis.data });
                      }}
                    >
                      {paymentBasisSchema.options.map((basis) => (
                        <option key={basis} value={basis}>
                          {paymentBases[basis]}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                </div>
                {payment.basis === 'contingent' && (
                  <FormField
                    id={paymentBox(index, 'condition')}
                    label={
                      <>
                        What it depends on<span className="sr-only"> for {which}</span>
                      </>
                    }
                    hint="For example, an accepted progress report."
                    error={form.errorFor(paymentBox(index, 'condition'))}
                  >
                    <Input
                      value={payment.condition}
                      autoComplete="off"
                      onChange={(event) => {
                        edit(payment.key, { condition: event.currentTarget.value });
                      }}
                    />
                  </FormField>
                )}
                {takesPaidDate(schedule, payment, sent) && (
                  <DateInput
                    legend={
                      <>
                        Paid on (optional)<span className="sr-only"> for {which}</span>
                      </>
                    }
                    {...(schedule.paymentsSince
                      ? {
                          hint: `Only for money paid before ${formatDate(schedule.paymentsSince)}, when Payments was switched on. A payment made since gets its date from the payment run.`,
                        }
                      : {})}
                    id={paymentBox(index, 'paidOn')}
                    value={payment.paidOn ?? ''}
                    error={form.errorFor(paymentBox(index, 'paidOn'))}
                    onChange={(answer) => {
                      edit(payment.key, { paidOn: answer || null });
                    }}
                  />
                )}
                <div>
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setDrafts(drafts.filter((other) => other.key !== payment.key));
                    }}
                  >
                    Remove<span className="sr-only"> {which}</span>
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <div>
        <Button
          id="add-payment"
          aria-disabled={drafts.length >= MAX_PAYMENTS || undefined}
          onClick={add}
        >
          Add a payment
        </Button>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {submit}
        </Button>
      </div>
    </form>
  );
}

/** The schedule being changed, which remembers when the copy it was filled from was last changed. */
function OpenedSchedule({
  save,
  ...editor
}: Omit<ScheduleEditorProps, 'save'> & {
  save: (drafts: readonly PaymentDraft[], options: OpenedAt) => Promise<void>;
}) {
  const opened = useOpened({ updatedAt: editor.schedule.updatedAt ?? null });
  return (
    <ScheduleEditor {...editor} save={(drafts) => opened((options) => save(drafts, options))} />
  );
}

function PaymentsView({
  submissionId,
  loaded,
  reads,
  signed,
  onChanged,
}: {
  submissionId: string;
  loaded: PaymentSchedule;
  reads: number;
  signed: number;
  onChanged: (() => void) | undefined;
}) {
  const [schedule, setSchedule] = useState(loaded);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  /** The payment the member is being asked about: its condition, or a grant with no agreement. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const canChange = useCan('grants.decisions.record');
  const canSend = useCan('grants.payments.request') && schedule.paymentsOn;

  // Reads them again once something else on the page may have moved what holds each one.
  useEffect(() => {
    if (reads === 0) return undefined;
    let current = true;
    void loadPayments(submissionId).then(
      (next) => {
        if (current) setSchedule(next);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [reads, submissionId]);

  async function run(action: () => Promise<PaymentSchedule>, done: string) {
    try {
      setProblem('');
      setNotice('');
      setSchedule(await action());
      setNotice(done);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  /** Sending to Payments and taking back sit under the paid column, so the table stays narrow enough for its panel. */
  const withPayments = (column: Column<Payment>): Column<Payment> => ({
    ...column,
    cell: (payment) => (
      <span className="flex flex-col items-start gap-2">
        {column.cell(payment)}
        {paymentsAction(payment)}
      </span>
    ),
  });
  const { unsignedBy } = schedule;
  /** The award was lowered after its payments were scheduled (#1072). */
  const over = (schedule.totals.unscheduledMinor ?? 0) < 0 && schedule.changes !== 'never';
  const paymentsAction = (payment: Payment) => {
    const due = `the payment due ${formatDate(payment.dueOn)}`;
    const send = () =>
      void run(
        () => sendToPayments(submissionId, payment.id, { withoutAgreement: unsignedBy !== null }),
        'Sent to Payments.',
      ).then(() => {
        setConfirming(null);
      });
    const contingent = payment.basis === 'contingent';
    if (payment.sent === null) {
      if (
        payment.paidOn !== null ||
        payment.held !== null ||
        schedule.changes === 'never' ||
        over
      ) {
        return null;
      }
      if (confirming === payment.id) {
        return (
          <span className="flex w-52 flex-col items-start gap-2 whitespace-normal">
            {unsignedBy !== null && (
              <span className="text-sm text-ink">
                No agreement is written for this grant. You usually ask {unsignedBy} people to sign
                one.
              </span>
            )}
            {contingent && (
              <span className="text-sm text-ink">
                This payment depends on: {payment.condition}. Send it only if that has happened.
              </span>
            )}
            <span className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={send}>
                {[
                  contingent ? 'Condition met, send' : 'Send',
                  unsignedBy === null ? '' : ' without an agreement',
                ].join('')}
                <span className="sr-only">: {due}</span>
              </Button>
              <Button
                onClick={() => {
                  setConfirming(null);
                }}
              >
                Cancel
              </Button>
            </span>
          </span>
        );
      }
      return (
        <Button
          onClick={
            contingent || unsignedBy !== null
              ? () => {
                  setConfirming(payment.id);
                }
              : send
          }
        >
          Send to Payments<span className="sr-only">: {due}</span>
        </Button>
      );
    }
    return payment.sent.status === 'waiting' || payment.sent.status === 'cancelled' ? (
      <Button
        onClick={() =>
          void run(
            () => takeBackFromPayments(submissionId, payment.id),
            'Taken back from Payments.',
          )
        }
      >
        Take back<span className="sr-only">: {due}</span>
      </Button>
    ) : null;
  };

  if (editing) {
    return (
      <div className="flex flex-col gap-4">
        <EndsSignatures signed={signed} />
        <OpenedSchedule
          schedule={schedule}
          submit="Save payments"
          save={async (drafts, options) => {
            setSchedule(await savePayments(submissionId, paymentsBody(drafts), options));
            setNotice('Payments saved.');
            setEditing(false);
            onChanged?.();
          }}
          onCancel={() => {
            setEditing(false);
          }}
        />
      </div>
    );
  }
  if (schedule.awardMinor === null && schedule.payments.length === 0) {
    return (
      <EmptyState title="No award yet" headingLevel="h3">
        <p>Payments are scheduled once the application has an award in its decision.</p>
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <SaidNotice>{notice}</SaidNotice>
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <Stats
        label="Payment totals"
        items={[
          { label: 'Award', value: pounds(schedule.awardMinor, schedule.currency) },
          { label: 'Scheduled', value: pounds(schedule.totals.scheduledMinor, schedule.currency) },
          { label: 'Paid', value: pounds(schedule.totals.paidMinor, schedule.currency) },
          {
            label: 'Not yet scheduled',
            value: pounds(schedule.totals.unscheduledMinor, schedule.currency),
          },
        ]}
      />
      {over && (
        <Notice tone="warning" title="These payments add up to more than the award">
          <p>
            The award has changed since they were scheduled. Lower them to fit it. None can be sent
            to be paid until then.
          </p>
        </Notice>
      )}
      {schedule.payments.length === 0 ? (
        <p className="text-body text-muted">No payments are scheduled yet.</p>
      ) : (
        <DataTable
          caption="Payments, one row for each payment"
          captionHidden
          columns={
            canSend
              ? columnsIn(schedule.currency).map((column) =>
                  column.key === 'paid' ? withPayments(column) : column,
                )
              : columnsIn(schedule.currency)
          }
          rows={schedule.payments}
          rowKey={(payment) => payment.id}
        />
      )}
      {schedule.changes === 'by_variation' && (
        <p className="text-body text-muted">
          The grantee has accepted the agreement, so the payments change only through a variation.
        </p>
      )}
      {canChange && schedule.awardMinor !== null && schedule.changes === 'directly' && (
        <div>
          <Button
            onClick={() => {
              setNotice('');
              setProblem('');
              setEditing(true);
            }}
          >
            {schedule.payments.length === 0 ? 'Schedule payments' : 'Change the payments'}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A submission's payment schedule, against its award: liabilities and contingent payments. */
export function PaymentsSection({
  submissionId,
  reads = 0,
  signed = 0,
  onChanged,
}: {
  submissionId: string;
  /** Goes up when the payments should be read again. */
  reads?: number;
  /** How many signatures on the agreement a change to the payments would end. */
  signed?: number;
  /** Told when the schedule is saved, so what reads it can read it again. */
  onChanged?: () => void;
}) {
  const { state, retry } = useLoad(loadPayments, submissionId);
  return (
    <Panel title="Payments">
      <p className="-mt-2 text-sm text-muted">
        A liability is a payment you are bound to make. A contingent payment depends on a condition,
        such as an accepted progress report. Both count towards your commitments. Where your
        organisation uses Payments, send a payment there when it is ready to be paid.
      </p>
      <WhenLoaded state={state} label="Loading the payments" retry={retry}>
        {(schedule) => (
          <PaymentsView
            submissionId={submissionId}
            loaded={schedule}
            reads={reads}
            signed={signed}
            onChanged={onChanged}
          />
        )}
      </WhenLoaded>
    </Panel>
  );
}
