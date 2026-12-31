// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Remittance advice for a paid run: one advice for each payee, saying what
// the run paid them, on which day, to which account, and the reference their
// bank statement shows against each payment. The page prints one payee to a
// sheet (the browser's print window can save PDFs), and downloads the lot as
// CSV for a mail merge. It is made from the run as it stands and kept nowhere.

import {
  Button,
  DataTable,
  FormField,
  Link,
  Notice,
  PageHeader,
  Select,
  useLoad,
  usePaperColours,
  useParams,
  useSession,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { LANGUAGE, csvText, isCurrency, minorDigitsOf } from '@pixel-scientists/domain/platform';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { PaymentRun, PaymentRunItem } from '../contracts/index.ts';
import { saveText } from './download.ts';
import { loadRun } from './loaders.ts';
import { PAYMENTS_PATH, runPath } from './paths.ts';
import { ending, formatDate, paymentsCount, pounds, sourceWords } from './words.ts';

/** One payee's share of a run. */
export interface Advice {
  readonly payeePartyId: string;
  readonly payeeName: string;
  /** The payee's name now, where it has changed since the run was made. */
  readonly payeeNameNow: string | null;
  readonly accounts: readonly string[];
  readonly items: readonly PaymentRunItem[];
  /** What reached the payee: a payment the bank sent back is listed, and is not in the total. */
  readonly totalMinor: number;
  /** What the bank sent back of it (#285). */
  readonly cameBackMinor: number;
}

const sumOf = (items: readonly PaymentRunItem[]): number =>
  items.reduce((sum, item) => sum + item.amountMinor, 0);

/** The run's payments by payee, in name order, each payee's soonest due first. */
export function advicesOf(items: readonly PaymentRunItem[]): Advice[] {
  const byPayee = new Map<string, PaymentRunItem[]>();
  for (const item of items) {
    const list = byPayee.get(item.payeePartyId) ?? [];
    list.push(item);
    byPayee.set(item.payeePartyId, list);
  }
  return [...byPayee.entries()]
    .map(([payeePartyId, list]) => {
      const sorted = [...list].sort(
        (a, b) => a.dueOn.localeCompare(b.dueOn) || a.reference.localeCompare(b.reference),
      );
      return {
        payeePartyId,
        payeeName: sorted[0]?.payeeName ?? '',
        payeeNameNow: sorted[0]?.payeeNameNow ?? null,
        // Bank details deleted since leave no account to name.
        accounts: [
          ...new Set(
            sorted.flatMap((item) =>
              item.accountLast4 === null ? [] : [ending(item.accountLast4)],
            ),
          ),
        ],
        items: sorted,
        totalMinor: sumOf(sorted.filter((item) => item.cameBack === null)),
        cameBackMinor: sumOf(sorted.filter((item) => item.cameBack !== null)),
      };
    })
    .sort((a, b) => a.payeeName.localeCompare(b.payeeName, LANGUAGE));
}

/** An amount as a mail merge reads it: "750.50", with as many decimal places as the currency has. */
const amountText = (amountMinor: number, currency: string): string => {
  const digits = isCurrency(currency) ? minorDigitsOf(currency) : 2;
  return (amountMinor / 10 ** digits).toFixed(digits);
};

/**
 * Every payment of the run, one row each, for a mail merge. A payee's name is the applicant's
 * own words, so each cell is written as the shared CSV writer does: one a spreadsheet would
 * run as a formula shows as text instead.
 */
export function remittanceCsv(
  run: Pick<PaymentRun, 'paidOn' | 'currency'>,
  advices: readonly Advice[],
): string {
  return csvText(
    [
      'Payee',
      'Paid on',
      'Account',
      'Reference',
      'For',
      'Due',
      'Amount',
      'Currency',
      'Came back on',
    ],
    advices.flatMap((advice) =>
      advice.items.map((item) => [
        advice.payeeName,
        run.paidOn ?? '',
        ending(item.accountLast4),
        item.reference,
        sourceWords(item.source),
        item.dueOn,
        amountText(item.amountMinor, run.currency),
        run.currency,
        item.cameBack?.on ?? '',
      ]),
    ),
  );
}

const columnsIn = (currency: string): readonly Column<PaymentRunItem>[] => [
  {
    key: 'reference',
    header: 'Reference',
    rowHeader: true,
    cell: (item) => <span className="font-mono">{item.reference}</span>,
  },
  { key: 'for', header: 'For', cell: (item) => sourceWords(item.source) },
  { key: 'due', header: 'Due', cell: (item) => formatDate(item.dueOn) },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (item) => (
      <>
        {pounds(item.amountMinor, currency)}
        {item.cameBack !== null && (
          <span className="block text-sm text-muted">
            Came back to us on {formatDate(item.cameBack.on)}
          </span>
        )}
      </>
    ),
  },
];

function AdviceSheet({
  advice,
  funder,
  paidOn,
  currency,
  last,
}: {
  advice: Advice;
  funder: string | null;
  paidOn: string;
  /** The currency the run paid (#144). */
  currency: string;
  last: boolean;
}) {
  const headingId = `advice-${advice.payeePartyId}`;
  const where =
    advice.accounts.length === 0
      ? ''
      : ` to your account ${advice.accounts.join(' and ').toLowerCase()}`;
  /** How many of them the bank sent back: they were sent, and never paid. */
  const back = advice.items.filter((item) => item.cameBack !== null).length;
  const all = paymentsCount(advice.items.length);
  const sent =
    back === 0
      ? `We paid ${all} on ${formatDate(paidOn)}${where}.`
      : `We sent ${all} on ${formatDate(paidOn)}${where}, and ${
          back < advice.items.length ? String(back) : back === 1 ? 'it' : 'all of them'
        } came back to us from the bank.`;
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-4 border-t border-divider pt-6 print:border-t-0 print:pt-0"
      style={last ? undefined : { breakAfter: 'page' }}
    >
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="text-xl font-semibold">
          {advice.payeeName}
        </h2>
        {advice.payeeNameNow !== null && (
          <p className="text-body">Now called {advice.payeeNameNow}.</p>
        )}
        <p className="text-body text-muted">
          {funder === null ? 'Remittance advice' : `Remittance advice from ${funder}`}
        </p>
      </div>
      <p className="text-body">
        {sent} Each payment shows on your bank statement with the reference below.
      </p>
      <DataTable
        caption={`Payments to ${advice.payeeName}`}
        captionHidden
        columns={columnsIn(currency)}
        rows={advice.items}
        rowKey={(item) => item.requestId}
      />
      <p className="text-body font-semibold">Total paid: {pounds(advice.totalMinor, currency)}</p>
      {advice.cameBackMinor > 0 && (
        <p className="text-body">
          {pounds(advice.cameBackMinor, currency)} came back to us from the bank, so it is not in
          the total.
        </p>
      )}
    </section>
  );
}

function Remittance({ run }: { run: PaymentRun }) {
  usePaperColours();
  const { state } = useSession();
  const funder =
    state.status === 'ready' ? (state.session.activeMembership?.tenant.name ?? null) : null;
  const advices = advicesOf(run.items);
  const [payee, setPayee] = useState('');
  const shown = payee === '' ? advices : advices.filter((advice) => advice.payeePartyId === payee);
  const breadcrumbs = [
    { label: 'Payments', to: PAYMENTS_PATH },
    { label: 'Payment run', to: runPath(run.id) },
    { label: 'Remittance advice' },
  ];

  if (run.status !== 'paid' || run.paidOn === null) {
    return (
      <>
        <PageHeader title="Remittance advice" breadcrumbs={breadcrumbs} />
        <Notice tone="info" title="Not paid yet">
          Remittance advice is ready once you record the day the bank paid this run.{' '}
          <Link to={runPath(run.id)}>Back to the payment run</Link>
        </Notice>
      </>
    );
  }
  const { paidOn } = run;

  return (
    <>
      {/* Each sheet goes to a payee, so it starts with their name and nothing meant for staff. */}
      <div className="print:hidden">
        <PageHeader
          title="Remittance advice"
          breadcrumbs={breadcrumbs}
          description={`What this run paid each payee on ${formatDate(paidOn)}. Print one payee to a sheet, or save them as PDFs from the print window.`}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                onClick={() => {
                  window.print();
                }}
              >
                Print or save as PDF
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  saveText(
                    `remittance-${run.id.slice(0, 8)}.csv`,
                    remittanceCsv(run, advices),
                    'text/csv;charset=utf-8',
                  );
                }}
              >
                Download CSV
              </Button>
            </div>
          }
        />
      </div>
      {advices.length > 1 && (
        <div className="print:hidden">
          <FormField id="remittance-payee" label="Show" className="w-64">
            <Select
              value={payee}
              onChange={(event) => {
                setPayee(event.currentTarget.value);
              }}
            >
              <option value="">Every payee ({String(advices.length)})</option>
              {advices.map((advice) => (
                <option key={advice.payeePartyId} value={advice.payeePartyId}>
                  {advice.payeeName}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
      )}
      {shown.map((advice, index) => (
        <AdviceSheet
          key={advice.payeePartyId}
          advice={advice}
          funder={funder}
          paidOn={paidOn}
          currency={run.currency}
          last={index === shown.length - 1}
        />
      ))}
    </>
  );
}

export default function RemittancePage() {
  const { runId = '' } = useParams();
  const { state, retry } = useLoad(loadRun, runId);
  return (
    <div className="flex flex-col gap-stack">
      <WhenLoaded state={state} label="Loading the remittance advice" retry={retry}>
        {(run) => <Remittance run={run} />}
      </WhenLoaded>
    </div>
  );
}
