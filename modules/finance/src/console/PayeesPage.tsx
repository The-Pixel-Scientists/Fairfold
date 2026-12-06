// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Tag,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';

import { payeeStates } from '../contracts/index.ts';
import type { Payee, PayeeState } from '../contracts/index.ts';
import { loadPayees } from './loaders.ts';
import { PAYMENTS_PATH, payeePath } from './paths.ts';
import { ending, pounds } from './words.ts';

const tones = {
  none: 'warning',
  proposed: 'warning',
  cooling_off: 'info',
  active: 'success',
} as const satisfies Record<PayeeState, TagTone>;

const columns: readonly Column<Payee>[] = [
  {
    key: 'name',
    header: 'Payee',
    rowHeader: true,
    cell: (payee) => <Link to={payeePath(payee.partyId)}>{payee.name}</Link>,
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
  { key: 'count', header: 'Payments waiting', align: 'end', cell: (payee) => payee.waitingCount },
  {
    key: 'amount',
    header: 'Amount waiting',
    align: 'end',
    cell: (payee) => pounds(payee.waitingMinor),
  },
];

/** Everyone with a payment asked for them or bank details on record, and whether they can be paid. */
export default function PayeesPage() {
  const { state, retry } = useLoad(loadPayees);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Payees and bank details"
        description="Who you pay, and whether their bank details are ready. One person enters a payee's details and someone else checks them with the payee before they can be used."
        breadcrumbs={[{ label: 'Payments', to: PAYMENTS_PATH }, { label: 'Payees' }]}
      />
      <WhenLoaded state={state} label="Loading payees" retry={retry}>
        {({ payees }) =>
          payees.length === 0 ? (
            <EmptyState title="No payees yet">
              <p>A payee appears here when another tool asks for a payment to them.</p>
            </EmptyState>
          ) : (
            <DataTable
              caption="Payees"
              captionHidden
              columns={columns}
              rows={payees}
              rowKey={(payee) => payee.partyId}
            />
          )
        }
      </WhenLoaded>
    </div>
  );
}
