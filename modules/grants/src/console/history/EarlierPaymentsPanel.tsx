// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The payments another system made against a grant before Fairfold (#215),
// for the grant page. Shows nothing for a grant with none, which is most.

import { DataTable, Panel, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { HistoryPayments } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';
import { loadHistoryPayments } from './words.ts';

type Payment = HistoryPayments['payments'][number];

const columns: readonly Column<Payment>[] = [
  { key: 'paid', header: 'Paid', rowHeader: true, cell: (item) => formatDate(item.paidOn) },
  {
    key: 'reference',
    header: 'Reference',
    cell: (item) => <span className="break-all">{item.reference}</span>,
  },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (item) => pounds(item.amountMinor, item.currency),
  },
];

/** Payments loaded from the earlier system, included in the grant's paid figures. */
export function EarlierPaymentsPanel({ submissionId }: { submissionId: string }) {
  const { state } = useLoad(loadHistoryPayments, submissionId);
  if (state.status !== 'ready' || state.value.payments.length === 0) return null;
  const { payments } = state.value;
  return (
    <Panel title="Paid before Fairfold">
      <div className="flex flex-col gap-3">
        <p className="text-body text-muted">
          Loaded from your earlier system and counted in what has been paid.
        </p>
        <DataTable
          caption="Payments made by your earlier system"
          captionHidden
          columns={columns}
          rows={payments}
          rowKey={(item) => item.id}
        />
      </div>
    </Panel>
  );
}
