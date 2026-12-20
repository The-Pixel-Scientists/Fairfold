// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who a mailing went to, one person a row, with what became of their email:
// sent, left out and why, could not be sent, or still waiting. Names come
// from the shared record; a person whose record was merged or erased shows
// as such. A name opens the person's CRM page for a member who may read it.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Link,
  Select,
  WhenLoaded,
  asProblem,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { listDeliveries } from '../contracts/index.ts';
import type { DeliveryPage, DeliveryState, NamedDelivery } from '../contracts/index.ts';
import { crmPersonPath } from './paths.ts';
import { formatMoment, reasonWords } from './words.ts';

const filters: readonly (readonly [DeliveryState | '', string])[] = [
  ['', 'Everyone'],
  ['sent', 'Sent'],
  ['skipped', 'Left out'],
  ['failed', 'Could not be sent'],
  ['pending', 'Waiting'],
];

/** The filter's key: the mailing, the state, and a count that changes when the mailing does. */
interface Query {
  mailingId: string;
  state: DeliveryState | '';
  version: string;
}

/** The first page for the filter, with the key it was read for: a new filter shows its own rows. */
const loadPage = async (key: string): Promise<{ key: string; page: DeliveryPage }> => {
  const { mailingId, state } = JSON.parse(key) as Query;
  const page = await call(listDeliveries, {
    params: { mailingId },
    query: state === '' ? {} : { state },
  });
  return { key, page };
};

function personName(row: NamedDelivery): string {
  if (row.name === null) return 'No name on record';
  return row.current ? row.name : `${row.name} (merged or erased)`;
}

function Rows({ first, query }: { first: DeliveryPage; query: Query }) {
  const crm = useCan('crm.records.read');
  const [rows, setRows] = useState<readonly NamedDelivery[]>(first.deliveries);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState('');

  const columns: readonly Column<NamedDelivery>[] = [
    {
      key: 'person',
      header: 'Person',
      rowHeader: true,
      cell: (row) =>
        crm && row.current ? (
          <Link to={crmPersonPath(row.personId)}>{personName(row)}</Link>
        ) : (
          personName(row)
        ),
    },
    { key: 'outcome', header: 'What happened', cell: (row) => reasonWords(row.state, row.code) },
    {
      key: 'when',
      header: 'When',
      cell: (row) => (row.attemptedAt === null ? 'Not yet' : formatMoment(row.attemptedAt)),
    },
    {
      key: 'retries',
      header: 'Tried again',
      align: 'end',
      cell: (row) =>
        row.retries === 0 ? 'No' : `${String(row.retries)} ${row.retries === 1 ? 'time' : 'times'}`,
    },
  ];

  function more() {
    if (cursor === null) return;
    setFailed(null);
    call(listDeliveries, {
      params: { mailingId: query.mailingId },
      query: { ...(query.state === '' ? {} : { state: query.state }), cursor },
    }).then(
      (next) => {
        setRows((current) => [...current, ...next.deliveries]);
        setCursor(next.nextCursor);
        setSaid(`Showing ${String(rows.length + next.deliveries.length)} people.`);
      },
      (error: unknown) => {
        setFailed(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      },
    );
  }

  return (
    <>
      <DataTable
        caption="People and what happened to their email"
        captionHidden
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        empty={
          <EmptyState title="No one here" headingLevel="h3">
            <p>No one in this mailing’s audience ended this way.</p>
          </EmptyState>
        }
      />
      <p role="status" className="sr-only">
        {said}
      </p>
      {failed !== null && (
        <p role="alert" className="text-danger">
          {failed}
        </p>
      )}
      {cursor !== null && (
        <div>
          <Button onClick={more}>Show more people</Button>
        </div>
      )}
    </>
  );
}

/** The people a mailing went to, filtered by what became of their email. */
export function MailingRecipients({ mailingId, version }: { mailingId: string; version: string }) {
  const [state, setState] = useState<DeliveryState | ''>('');
  const query: Query = { mailingId, state, version };
  const key = JSON.stringify(query);
  const { state: loaded, retry } = useLoad(loadPage, key);
  return (
    <>
      <FormField id="recipient-state" label="Show">
        <Select
          value={state}
          onChange={(event) => {
            setState(event.currentTarget.value as DeliveryState | '');
          }}
        >
          {filters.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </FormField>
      <WhenLoaded state={loaded} label="Loading who it went to" retry={retry}>
        {(loaded) => <Rows key={loaded.key} first={loaded.page} query={query} />}
      </WhenLoaded>
    </>
  );
}
