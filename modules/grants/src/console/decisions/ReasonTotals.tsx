// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the reasons for giving no award add up to: on the organisation's list
// of reasons, and beside the decisions of one round.

import { DataTable, EmptyState, Stats } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { ReasonFigures } from '../../contracts/index.ts';

type Counted = ReasonFigures['reasons'][number];

const columns: readonly Column<Counted>[] = [
  {
    key: 'label',
    header: 'Reason',
    rowHeader: true,
    cell: ({ label }) => <span className="block min-w-48 whitespace-normal">{label}</span>,
  },
  { key: 'declined', header: 'Declined', align: 'end', cell: ({ declined }) => declined },
  { key: 'waitlisted', header: 'Waitlisted', align: 'end', cell: ({ waitlisted }) => waitlisted },
];

export function ReasonTotals({ figures }: { figures: ReasonFigures }) {
  const { decided, withoutReason, withFeedback, reasons } = figures;
  if (decided === 0) {
    return (
      <EmptyState title="Nothing to count yet">
        <p>Figures appear once somebody records an application as declined or waitlisted.</p>
      </EmptyState>
    );
  }
  return (
    <>
      <Stats
        label="Decisions with no award"
        items={[
          { label: 'Declined or waitlisted', value: decided },
          { label: 'With no reason', value: withoutReason },
          { label: 'With feedback', value: withFeedback },
        ]}
      />
      {reasons.length > 0 && (
        <DataTable
          caption="A decision can give several reasons"
          columns={columns}
          rows={reasons}
          rowKey={({ key }) => key}
        />
      )}
    </>
  );
}
