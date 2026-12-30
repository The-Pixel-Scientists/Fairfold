// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a payee has been paid, all time: on the payee's own page, and on the
// organisation's record in CRM, where the payee is the organisation.

import { DataTable, Link, Panel, Stats, Tag, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { PaymentLedger, PaymentRequest } from '../contracts/index.ts';
import { loadLedger } from './loaders.ts';
import { EVER, payeeLedgerPath } from './paths.ts';
import { formatDate, pounds, sourceWords } from './words.ts';

const lastPaid = (payments: readonly PaymentRequest[]) => {
  const paidOn = payments[0]?.paidOn;
  return paidOn === undefined || paidOn === null ? 'Not yet' : formatDate(paidOn);
};

const loadPaidTo = (partyId: string) => loadLedger({ payee: partyId, from: EVER });

const paidColumns: readonly Column<PaymentRequest>[] = [
  {
    key: 'paid',
    header: 'Paid on',
    rowHeader: true,
    cell: (payment) => (payment.paidOn === null ? '' : formatDate(payment.paidOn)),
  },
  {
    key: 'for',
    header: 'For',
    cell: (payment) => (
      <>
        {sourceWords(payment.source)}
        {payment.cameBack !== null && (
          // Paid that day, then sent back by the bank, and so not in the total (#285).
          <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            <Tag tone="warning">Came back</Tag>
            {formatDate(payment.cameBack.on)}
          </span>
        )}
      </>
    ),
  },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (payment) => pounds(payment.amountMinor, payment.currency),
  },
];

function Made({ ledger }: { ledger: PaymentLedger }) {
  return (
    <>
      <Stats
        label="Paid to this payee"
        items={[
          { label: 'Payments', value: String(ledger.totals.payments) },
          {
            label: 'Paid in all',
            // What reached the payee: a payment the bank sent back is not counted (#285).
            value: pounds(ledger.totals.paidMinor - ledger.totals.returnedMinor, ledger.currency),
            ...(ledger.totals.returned === 0
              ? {}
              : {
                  detail: `Not counting ${pounds(ledger.totals.returnedMinor, ledger.currency)} that came back from the bank`,
                }),
          },
          { label: 'Last paid', value: lastPaid(ledger.payments) },
        ]}
      />
      <DataTable
        caption="The latest payments to this payee"
        columns={paidColumns}
        rows={ledger.payments.slice(0, 5)}
        rowKey={(payment) => payment.id}
      />
    </>
  );
}

/** What this payee has been paid, all time, with the latest payments. */
export function PaymentsMadePanel({ partyId, name }: { partyId: string; name: string }) {
  const { state, retry } = useLoad(loadPaidTo, partyId);
  return (
    <Panel
      title="Payments made"
      actions={
        <Link to={payeeLedgerPath(partyId)} className="min-w-0 wrap-anywhere">
          Every payment to {name}
        </Link>
      }
    >
      <WhenLoaded state={state} label="Loading the payments made" retry={retry}>
        {(ledger) =>
          ledger.totals.payments === 0 ? (
            <p className="text-body text-muted">Nothing has been paid to this payee yet.</p>
          ) : (
            <Made ledger={ledger} />
          )
        }
      </WhenLoaded>
    </Panel>
  );
}

/** On an organisation's record: what it has been paid, shown only once something has. */
export function OrganisationPaymentsPanel({ organisationId }: { organisationId: string }) {
  const { state } = useLoad(loadPaidTo, organisationId);
  if (state.status !== 'ready' || state.value.totals.payments === 0) return null;
  return (
    <Panel
      title="Payments made"
      actions={<Link to={payeeLedgerPath(organisationId)}>Every payment in the ledger</Link>}
    >
      <Made ledger={state.value} />
    </Panel>
  );
}
