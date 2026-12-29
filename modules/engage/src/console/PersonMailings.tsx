// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a person's page in CRM: the mailings sent, or meant, to them, newest
// first, with what became of each. Shown only once there is one.

import { call } from '@pixel-scientists/domain/api';
import { DataTable, Link, Panel, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { listPersonDeliveries } from '../contracts/index.ts';
import type { PersonDeliveryList } from '../contracts/index.ts';
import { mailingPath } from './paths.ts';
import { formatMoment, reasonWords } from './words.ts';

type Row = PersonDeliveryList['deliveries'][number];

const loadFor = (personId: string) => call(listPersonDeliveries, { query: { person: personId } });

const columns: readonly Column<Row>[] = [
  {
    key: 'mailing',
    header: 'Mailing',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
        <Link to={mailingPath(row.mailingId)}>{row.mailingName}</Link>
        {row.subject !== '' && <span className="block text-sm text-muted">{row.subject}</span>}
      </span>
    ),
  },
  { key: 'outcome', header: 'What happened', cell: (row) => reasonWords(row.state, row.code) },
  {
    key: 'when',
    header: 'When',
    cell: (row) => (row.attemptedAt === null ? 'Not yet' : formatMoment(row.attemptedAt)),
  },
];

export function PersonMailingsPanel({ personId }: { personId: string }) {
  const { state } = useLoad(loadFor, personId);
  if (state.status !== 'ready' || state.value.deliveries.length === 0) return null;
  return (
    <Panel title="Mailings">
      <DataTable
        caption="Mailings sent to this person, newest first"
        captionHidden
        columns={columns}
        rows={state.value.deliveries}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}
