// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The top of Payments: what is waiting and what has gone out, as figures, and
// the steps that are waiting on someone, each with the place to take it. Built
// from what the page reads: the waiting payments, the runs not yet paid, and
// the count and totals of the runs paid in the last year, which the server
// adds up so the figure holds however many runs there are (#276).

import {
  Link,
  Notice,
  Stats,
  useBaseCurrency,
  useCan,
  useSession,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { NoticeTone } from '@pixel-scientists/ui';
import { formatTime } from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';

import type {
  AccountsOverview,
  OwedOverview,
  PaymentRequest,
  PaymentRequestTotals,
  PaymentRunList,
  PaymentRunSummary,
} from '../contracts/index.ts';
import { ACCOUNTS_PATH, OWED_PATH, PAYEES_PATH, runPath } from './paths.ts';
import { count, paymentsCount, pounds, readinessOf } from './words.ts';

const DAY = 86_400_000;

/** `date` moved by `days`, both as `2027-02-26`. */
export const shift = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Amounts in more than one currency, each in its own: "£1,200.00 and €300.00". Nothing at all is 0 in `base`. */
export function amountsIn(
  items: readonly { amountMinor: number; currency: string }[],
  base: string,
): string {
  const totals = new Map<string, number>();
  for (const { amountMinor, currency } of items) {
    totals.set(currency, (totals.get(currency) ?? 0) + amountMinor);
  }
  const held = [...totals].filter(([, minor]) => minor !== 0);
  if (held.length === 0) return pounds(0, base);
  return held.map(([currency, minor]) => pounds(minor, currency)).join(' and ');
}

const runsCount = (count: number): string => `${String(count)} ${count === 1 ? 'run' : 'runs'}`;

interface Step {
  key: string;
  tone: NoticeTone;
  title: string;
  detail: string;
  action: { to: string; label: string };
}

/** What money owed and the accounts package need, each a line that opens the place to do it. */
function besideSteps(
  owed: OwedOverview | null,
  accounts: AccountsOverview | null,
  can: { chase: boolean; writeOff: boolean; send: boolean },
  currency: string,
): Step[] {
  const steps: Step[] = [];
  if (owed !== null && can.writeOff && owed.counts.writeOffsWaiting > 0) {
    steps.push({
      key: 'write-offs',
      tone: 'warning',
      title: `${count(owed.counts.writeOffsWaiting, 'write-off')} waiting for approval`,
      detail: 'Someone asked to give up on money owed to you.',
      action: { to: `${OWED_PATH}?show=write_off`, label: 'See which' },
    });
  }
  if (owed !== null && can.chase && owed.counts.readyToChase > 0) {
    const late = amountsIn(
      owed.totals
        .filter(({ lateMinor }) => lateMinor > 0)
        .map(({ lateMinor, currency }) => ({ amountMinor: lateMinor, currency })),
      currency,
    );
    steps.push({
      key: 'chase',
      tone: 'warning',
      title: `${count(owed.counts.readyToChase, 'late payment')} to chase`,
      detail: `${late} owed to you is late.`,
      action: { to: `${OWED_PATH}?show=chase`, label: 'See which' },
    });
  }
  if (accounts?.link && can.send) {
    const { failed, ready } = accounts.counts;
    const inFile = accounts.link.layout !== null;
    if (accounts.link.status === 'stopped') {
      steps.push({
        key: 'accounts-stopped',
        tone: 'danger',
        title: 'The link to your accounts package has stopped',
        detail: 'Nothing is sent or read until someone puts it right.',
        action: { to: ACCOUNTS_PATH, label: 'See why' },
      });
    } else if (failed > 0 || ready > 0) {
      steps.push({
        key: 'accounts',
        tone: failed > 0 ? 'warning' : 'info',
        title:
          failed > 0
            ? `${count(failed, 'record')} refused by your accounts package`
            : `${count(ready, 'record')} ready for your accounts package`,
        detail:
          failed > 0
            ? 'Each says why.'
            : inFile
              ? 'Make a file of them to import.'
              : 'Nothing goes until someone sends it.',
        action: {
          to: ACCOUNTS_PATH,
          label: failed > 0 ? 'Put them right' : inFile ? 'Make a file' : 'Look and send',
        },
      });
    }
  }
  return steps;
}

/** The figures and next steps for the payments and runs given. */
export function PaymentsOverview({
  requests,
  totals = null,
  runs,
  paid,
  owed = null,
  accounts = null,
}: {
  /** The payments waiting, or the ones due soonest where there are more than a list holds. */
  requests: readonly PaymentRequest[];
  /** Every payment waiting, counted by the server, where `requests` is only some of them. */
  totals?: PaymentRequestTotals | null;
  /** The runs not yet paid or cancelled. */
  runs: readonly PaymentRunSummary[];
  /** How many runs the bank paid in the last year, and their totals. */
  paid: PaymentRunList['totals'];
  /** Money owed to the organisation, where it could be read. */
  owed?: OwedOverview | null;
  /** The link to the accounts package, where it could be read. */
  accounts?: AccountsOverview | null;
}) {
  const canApprove = useCan('finance.payment_runs.approve');
  const canRelease = useCan('finance.payment_runs.release');
  const canSeePayees = useCan('finance.payees.read');
  const canChase = useCan('finance.owed.manage');
  const canWriteOff = useCan('finance.write_offs.approve');
  const canSend = useCan('finance.accounts.send');
  const { state } = useSession();
  const me = state.status === 'ready' ? state.session.activeMembership?.id : undefined;
  const today = useTenantToday();
  const currency = useBaseCurrency();

  const base = (list: readonly PaymentRequest[]) =>
    amountsIn(
      list.map(({ base: { amountMinor, currency } }) => ({ amountMinor, currency })),
      currency,
    );
  const ready = requests.filter((request) => readinessOf(request) === 'ready');
  // Counted by the server where the list is cut short, so none past the list is missed.
  const again =
    totals?.sameDetails ?? requests.filter((request) => readinessOf(request) === 'same').length;
  const notReady = requests.filter((request) => !request.payable);
  const soon = requests.filter((request) => request.dueOn <= shift(today, 30));
  const overdue = requests.filter((request) => request.dueOn < today);
  const sum = (amounts: PaymentRequestTotals['amounts']) =>
    amountsIn(
      amounts.map(({ totalMinor, currency }) => ({ amountMinor: totalMinor, currency })),
      currency,
    );
  // Added up from the list where it is whole; from the server's count of every one where it is not.
  const waiting =
    totals === null
      ? {
          value: base(requests),
          detail: `${paymentsCount(requests.length)}, ${String(ready.length)} ready to pay`,
          soon: base(soon),
          overdue: overdue.length,
          unpaid: {
            payments: notReady.length,
            payees: new Set(notReady.map(({ payeePartyId }) => payeePartyId)).size,
            value: base(notReady),
          },
        }
      : {
          value: sum(totals.amounts),
          detail: `${paymentsCount(totals.payments)}, the ${formatNumber(requests.length)} due soonest listed below`,
          soon: sum(totals.dueSoon.amounts),
          overdue: totals.dueSoon.overdue,
          unpaid: {
            payments: totals.notPayable.payments,
            payees: totals.notPayable.payees,
            value: sum(totals.notPayable.amounts),
          },
        };
  const inRun = runs.filter(({ status }) =>
    ['draft', 'submitted', 'approved', 'released'].includes(status),
  );
  const runTotals = (list: readonly PaymentRunSummary[]) =>
    amountsIn(
      list.map(({ totalMinor, currency }) => ({ amountMinor: totalMinor, currency })),
      currency,
    );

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
  if (waiting.unpaid.payments > 0 && canSeePayees) {
    const { payees } = waiting.unpaid;
    steps.push({
      key: 'bank-details',
      tone: 'warning',
      title:
        payees === 1
          ? 'One payee has no bank details in use'
          : `${String(payees)} payees have no bank details in use`,
      detail: `${paymentsCount(waiting.unpaid.payments)} (${waiting.unpaid.value}) cannot go into a run until their details are approved and in use.`,
      action: { to: PAYEES_PATH, label: 'Payees and bank details' },
    });
  }

  if (again > 0 && canSeePayees) {
    steps.push({
      key: 'same-details',
      tone: 'warning',
      title: `${paymentsCount(again)} would go to the same bank details ${again === 1 ? 'it' : 'they'} came back from`,
      detail: `Check with the payee before ${again === 1 ? 'it goes' : 'they go'} into a run, and put new details in use if they have changed.`,
      action: { to: PAYEES_PATH, label: 'Payees and bank details' },
    });
  }

  steps.push(
    ...besideSteps(
      owed,
      accounts,
      { chase: canChase, writeOff: canWriteOff, send: canSend },
      currency,
    ),
  );

  return (
    <div className="flex flex-col gap-4">
      <Stats
        label="Payment figures"
        items={[
          {
            label: 'Waiting to be paid',
            value: waiting.value,
            detail: waiting.detail,
          },
          {
            label: 'Due in the next 30 days',
            value: waiting.soon,
            detail:
              waiting.overdue === 0
                ? 'None past its due date'
                : `${paymentsCount(waiting.overdue)} past the due date`,
          },
          {
            label: 'In a run, not yet paid',
            value: runTotals(inRun),
            detail: inRun.length === 0 ? 'No runs open' : runsCount(inRun.length),
          },
          {
            label: 'Paid in the last 12 months',
            // What stayed paid, as everywhere else: money the bank sent back is not counted (#960).
            value: amountsIn(
              paid.amounts.map(({ totalMinor, returnedMinor, currency }) => ({
                amountMinor: totalMinor - returnedMinor,
                currency,
              })),
              currency,
            ),
            detail: paid.amounts.some(({ returnedMinor }) => returnedMinor > 0)
              ? `${runsCount(paid.runs)}, not counting ${amountsIn(
                  paid.amounts.flatMap(({ returnedMinor, currency }) =>
                    returnedMinor === 0 ? [] : [{ amountMinor: returnedMinor, currency }],
                  ),
                  currency,
                )} that came back from the bank`
              : runsCount(paid.runs),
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
                  action={
                    // "See which" twice in a list of links says nothing, so the link carries its notice's title.
                    <Link to={step.action.to}>
                      {step.action.label}
                      <span className="sr-only">: {step.title}</span>
                    </Link>
                  }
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
