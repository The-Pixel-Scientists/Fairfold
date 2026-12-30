// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Tag,
  useListView,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';

import { payeeStates } from '../contracts/index.ts';
import type { Payee, PayeeState } from '../contracts/index.ts';
import { loadPayees } from './loaders.ts';
import { PAYMENTS_PATH, payeePath } from './paths.ts';
import { ending, nameCell, plainAmount, pounds } from './words.ts';
import { PaymentsSections } from './PaymentsSections.tsx';

const tones = {
  none: 'warning',
  proposed: 'warning',
  cooling_off: 'info',
  active: 'success',
} as const satisfies Record<PayeeState, TagTone>;

const columnsIn = (currency: string): readonly Column<Payee>[] => [
  {
    key: 'name',
    header: 'Payee',
    rowHeader: true,
    sortable: true,
    cell: (payee) => (
      <span className={nameCell}>
        <Link to={payeePath(payee.partyId)}>{payee.name}</Link>
      </span>
    ),
  },
  {
    key: 'details',
    header: 'Bank details',
    cell: (payee) => (
      <span className="flex flex-wrap items-center gap-2">
        <Tag tone={tones[payee.bankDetails]}>{payeeStates[payee.bankDetails]}</Tag>
        {payee.changePending && payee.bankDetails === 'active' && (
          <Tag tone="info">Change under way</Tag>
        )}
      </span>
    ),
  },
  {
    key: 'account',
    header: 'Account',
    cell: (payee) => (payee.accountLast4 === null ? 'None' : ending(payee.accountLast4)),
  },
  {
    key: 'count',
    header: 'Payments waiting',
    align: 'end',
    sortable: true,
    cell: (payee) => payee.waitingCount,
  },
  {
    key: 'amount',
    header: 'Amount waiting',
    align: 'end',
    sortable: true,
    cell: (payee) => pounds(payee.waitingMinor, currency),
  },
];

function Payees({ payees, currency }: { payees: readonly Payee[]; currency: string }) {
  const view = useListView({
    list: 'payees',
    noun: { one: 'payee', other: 'payees' },
    rows: payees,
    search: { label: 'Payee', text: (payee) => payee.name },
    filters: [
      {
        key: 'details',
        label: 'Bank details',
        all: 'Any bank details',
        options: (Object.keys(payeeStates) as PayeeState[]).map((key) => ({
          value: key,
          label: payeeStates[key],
        })),
        matches: (payee, value) => payee.bankDetails === value,
      },
      {
        key: 'change',
        label: 'Change under way',
        all: 'With or without a change',
        options: [
          { value: 'yes', label: 'Change under way' },
          { value: 'no', label: 'No change under way' },
        ],
        matches: (payee, value) => payee.changePending === (value === 'yes'),
      },
      {
        key: 'waiting',
        label: 'Payments waiting',
        all: 'With or without',
        options: [
          { value: 'yes', label: 'Some waiting' },
          { value: 'no', label: 'None waiting' },
        ],
        matches: (payee, value) => payee.waitingCount > 0 === (value === 'yes'),
      },
    ],
    sorts: {
      name: (payee) => payee.name,
      count: (payee) => payee.waitingCount,
      amount: (payee) => payee.waitingMinor,
    },
    csv: [
      { header: 'Payee', value: (payee) => payee.name },
      { header: 'Bank details', value: (payee) => payeeStates[payee.bankDetails] },
      { header: 'Change under way', value: (payee) => (payee.changePending ? 'Yes' : 'No') },
      { header: 'Payments waiting', value: (payee) => payee.waitingCount },
      {
        header: `Amount waiting (${currency})`,
        value: (payee) => plainAmount(payee.waitingMinor, currency),
      },
    ],
  });
  return (
    <div className="flex flex-col gap-4">
      {view.toolbar}
      {view.rows.length === 0 ? (
        <EmptyState title="No payees match" headingLevel="h2">
          <p>Try other words, or clear the search and filters.</p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Payees"
          captionHidden
          columns={columnsIn(currency)}
          rows={view.rows}
          rowKey={(payee) => payee.partyId}
          sort={view.sort}
          onSortChange={view.onSortChange}
        />
      )}
      {view.pager}
    </div>
  );
}

/** Everyone with a payment asked for them or bank details on record, and whether they can be paid. */
export default function PayeesPage() {
  const { state, retry } = useLoad(loadPayees);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Payees and bank details"
        description="Who you pay, and whether their bank details are ready. One person enters a payee's details and someone else checks them with the payee before they can be used."
        breadcrumbs={[{ label: 'Payments', to: PAYMENTS_PATH }, { label: 'Payees' }]}
      >
        <PaymentsSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading payees" retry={retry}>
        {({ payees, currency }) =>
          payees.length === 0 ? (
            <EmptyState title="No payees yet">
              <p>A payee appears here when another tool asks for a payment to them.</p>
            </EmptyState>
          ) : (
            <Payees payees={payees} currency={currency} />
          )
        }
      </WhenLoaded>
    </div>
  );
}
