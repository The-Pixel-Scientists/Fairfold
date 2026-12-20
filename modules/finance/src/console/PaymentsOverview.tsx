// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The top of Payments: what is waiting and what has gone out, as figures, and
// the steps that are waiting on someone, each with the place to take it. Built
// from what the page reads: the waiting payments, the runs not yet paid, and
// the count and totals of the runs paid in the last year, which the server
// adds up so the figure holds however many runs there are (#276).

import { Link, Notice, Stats, useCan, useSession } from '@pixel-scientists/ui';
import type { NoticeTone } from '@pixel-scientists/ui';
import { formatTime } from '@pixel-scientists/ui';

import type { PaymentRequest, PaymentRunList, PaymentRunSummary } from '../contracts/index.ts';
import { PAYEES_PATH, runPath } from './paths.ts';
import { paymentsCount, pounds, today as todayOnCalendar } from './words.ts';

const DAY = 86_400_000;

/** `date` moved by `days`, both as `2027-02-26`. */
export const shift = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Amounts in more than one currency, each in its own: "£1,200.00 and €300.00". */
export function amountsIn(items: readonly { amountMinor: number; currency: string }[]): string {
  const totals = new Map<string, number>();
  for (const { amountMinor, currency } of items) {
    totals.set(currency, (totals.get(currency) ?? 0) + amountMinor);
  }
  if (totals.size === 0) return pounds(0);
  return [...totals].map(([currency, minor]) => pounds(minor, currency)).join(' and ');
}

const runsCount = (count: number): string => `${String(count)} ${count === 1 ? 'run' : 'runs'}`;

interface Step {
  key: string;
  tone: NoticeTone;
  title: string;
  detail: string;
  action: { to: string; label: string };
}

/** The figures and next steps for the payments and runs given. */
export function PaymentsOverview({
  requests,
  runs,
  paid,
  now = new Date(),
}: {
  requests: readonly PaymentRequest[];
  /** The runs not yet paid or cancelled. */
  runs: readonly PaymentRunSummary[];
  /** How many runs the bank paid in the last year, and their totals. */
  paid: PaymentRunList['totals'];
  now?: Date;
}) {
  const canApprove = useCan('finance.payment_runs.approve');
  const canRelease = useCan('finance.payment_runs.release');
  const canSeePayees = useCan('finance.payees.read');
  const { state } = useSession();
  const me = state.status === 'ready' ? state.session.activeMembership?.id : undefined;
  const today = todayOnCalendar(now);

  const base = (list: readonly PaymentRequest[]) =>
    amountsIn(list.map(({ base: { amountMinor, currency } }) => ({ amountMinor, currency })));
  const ready = requests.filter((request) => request.payable);
  const notReady = requests.filter((request) => !request.payable);
  const soon = requests.filter((request) => request.dueOn <= shift(today, 30));
  const overdue = requests.filter((request) => request.dueOn < today);
  const inRun = runs.filter(({ status }) => ['submitted', 'approved', 'released'].includes(status));
  const runTotals = (list: readonly PaymentRunSummary[]) =>
    amountsIn(list.map(({ totalMinor, currency }) => ({ amountMinor: totalMinor, currency })));

  const steps: Step[] = [];
  for (const run of inRun) {
    const what = `${paymentsCount(run.itemCount)}, ${pounds(run.totalMinor, run.currency)}.`;
    const made = formatTime(run.createdAt);
    if (run.status === 'submitted' && canApprove && run.createdBy !== me) {
      steps.push({
        key: run.id,
        tone: 'warning',
        title: `Approve the payment run made ${made}`,
        detail: `${what} It waits for approval before its payment file can be released.`,
        action: { to: runPath(run.id), label: 'Open the run' },
      });
    } else if (run.status === 'approved' && canRelease) {
      steps.push({
        key: run.id,
        tone: 'info',
        title: `Release the payment file for the run made ${made}`,
        detail: `${what} It is approved; download its file for your bank.`,
        action: { to: runPath(run.id), label: 'Open the run' },
      });
    } else if (run.status === 'released' && canRelease) {
      steps.push({
        key: run.id,
        tone: 'info',
        title: `Record when the bank paid the run made ${made}`,
        detail: `${what} Its payment file was released; record the day once your bank shows the payments.`,
        action: { to: runPath(run.id), label: 'Open the run' },
      });
    }
  }
  if (notReady.length > 0 && canSeePayees) {
    const payees = new Set(notReady.map(({ payeePartyId }) => payeePartyId)).size;
    steps.push({
      key: 'bank-details',
      tone: 'warning',
      title:
        payees === 1
          ? 'One payee has no bank details in use'
          : `${String(payees)} payees have no bank details in use`,
      detail: `${paymentsCount(notReady.length)} (${base(notReady)}) cannot go into a run until their details are approved and in use.`,
      action: { to: PAYEES_PATH, label: 'Payees and bank details' },
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Stats
        label="Payment figures"
        items={[
          {
            label: 'Waiting to be paid',
            value: base(requests),
            detail: `${paymentsCount(requests.length)}, ${String(ready.length)} ready to pay`,
          },
          {
            label: 'Due in the next 30 days',
            value: base(soon),
            detail:
              overdue.length === 0
                ? 'None past its due date'
                : `${paymentsCount(overdue.length)} past the due date`,
          },
          {
            label: 'In a run, not yet paid',
            value: runTotals(inRun),
            detail: inRun.length === 0 ? 'No runs open' : runsCount(inRun.length),
          },
          {
            label: 'Paid in the last 12 months',
            value: amountsIn(
              paid.amounts.map(({ totalMinor, currency }) => ({
                amountMinor: totalMinor,
                currency,
              })),
            ),
            detail: runsCount(paid.runs),
          },
        ]}
      />
      {steps.length > 0 && (
        <section aria-labelledby="payments-steps" className="flex flex-col gap-3">
          <h2 id="payments-steps" className="text-lg font-semibold tracking-tight text-ink">
            What needs doing
          </h2>
          <ul className="flex flex-col gap-2">
            {steps.map((step) => (
              <li key={step.key}>
                <Notice
                  tone={step.tone}
                  title={step.title}
                  action={<Link to={step.action.to}>{step.action.label}</Link>}
                >
                  {step.detail}
                </Notice>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
