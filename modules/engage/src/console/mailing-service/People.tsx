// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Everybody who was sent to the mailing service, one a row, with what became
// of them and why. A name opens the person's CRM page for a member who may
// read it.

import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Link,
  Panel,
  Select,
  Tag,
  WhenLoaded,
  asProblem,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { servicePersonStates } from '../../contracts/index.ts';
import type {
  ServicePeoplePage,
  ServicePerson,
  ServicePersonState,
} from '../../contracts/index.ts';
import { loadServicePeople } from '../loaders.ts';
import { None } from '../Page.tsx';
import { crmPersonPath } from '../paths.ts';
import { formatMoment } from '../words.ts';
import { personReason, personStateWords } from './words.ts';

type Shown = ServicePersonState | '';

const loadFirst = async (key: string) => {
  const { state } = JSON.parse(key) as { state: Shown };
  return { key, page: await loadServicePeople(state === '' ? {} : { state }) };
};

function personName(row: ServicePerson): string {
  if (row.name === null) return 'No name on record';
  return row.current ? row.name : `${row.name} (merged or erased)`;
}

function Rows({ first, state }: { first: ServicePeoplePage; state: Shown }) {
  const crm = useCan('crm.records.read');
  const [rows, setRows] = useState(first.people);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState('');

  const columns: readonly Column<ServicePerson>[] = [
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
    {
      key: 'state',
      header: 'What became of them',
      cell: (row) => {
        const { label, tone } = personStateWords[row.state];
        const why = personReason(row);
        return (
          <>
            <Tag tone={tone}>{label}</Tag>
            {why !== '' && <span className="mt-1 block max-w-96 text-sm text-muted">{why}</span>}
          </>
        );
      },
    },
    {
      key: 'tags',
      header: 'Tags there',
      cell: (row) => (row.tags.length === 0 ? <None /> : row.tags.join(', ')),
    },
    {
      key: 'when',
      header: 'Last changed',
      cell: (row) => formatMoment(row.updatedAt),
    },
  ];

  function more() {
    if (cursor === null) return;
    setFailed(null);
    loadServicePeople({ ...(state === '' ? {} : { state }), cursor }).then(
      (next) => {
        setRows((current) => [...current, ...next.people]);
        setCursor(next.nextCursor);
        setSaid(`Showing ${String(rows.length + next.people.length)} people.`);
      },
      (error: unknown) => {
        setFailed(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      },
    );
  }

  return (
    <>
      <DataTable
        caption="People sent to the mailing service and what became of them"
        captionHidden
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        empty={
          <EmptyState title="No one here" headingLevel="h3">
            <p>
              {state === '' ? 'Nobody has been sent yet.' : 'Nobody who was sent is in this state.'}
            </p>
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

export function People({ version }: { version: string }) {
  const [state, setState] = useState<Shown>('');
  const { state: loaded, retry } = useLoad(loadFirst, JSON.stringify({ state, version }));
  return (
    <Panel title="What became of everybody">
      <div className="flex flex-col gap-4">
        <FormField id="service-person-state" label="Show">
          <Select
            value={state}
            onChange={(event) => {
              setState(event.currentTarget.value as Shown);
            }}
          >
            <option value="">Everyone</option>
            {servicePersonStates.map((value) => (
              <option key={value} value={value}>
                {personStateWords[value].label}
              </option>
            ))}
          </Select>
        </FormField>
        <WhenLoaded state={loaded} label="Loading who was sent" retry={retry}>
          {({ key, page }) => <Rows key={key} first={page} state={state} />}
        </WhenLoaded>
      </div>
    </Panel>
  );
}
