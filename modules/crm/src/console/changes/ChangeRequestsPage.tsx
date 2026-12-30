// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changes applicants asked for to their organisations (#197): those
// waiting first, then a click to see every decision. Each opens beside the
// record as it is, to approve or decline.

import {
  changeRequestStates,
  MAX_LISTED_CHANGE_REQUESTS,
  organisationChangeFields,
} from '@pixel-scientists/party/contracts';
import type { ChangeRequestSummary } from '@pixel-scientists/party/contracts';
import {
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Select,
  FormField,
  Tag,
  useLoad,
  useTenantDay,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import { Needs } from '../Needs.tsx';
import { changePath, loadChanges, stateTones } from './api.ts';
import { SectionNav } from '../SectionNav.tsx';

type Shown = 'pending' | 'decided' | 'all';

const loaders: Record<Shown, () => ReturnType<typeof loadChanges>> = {
  pending: () => loadChanges({ state: 'pending' }),
  decided: () => loadChanges({ state: 'decided' }),
  all: () => loadChanges({ state: 'all' }),
};

const dateOf = (iso: string) =>
  dateFormatOf({ dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));

/** The day a change was asked for, where the organisation is. */
function AskedOn({ at }: { at: string }) {
  const tenantDay = useTenantDay();
  return <>{dateOf(tenantDay(at))}</>;
}

const columns: readonly Column<ChangeRequestSummary>[] = [
  {
    key: 'organisation',
    header: 'Organisation',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-40 max-w-72 wrap-anywhere whitespace-normal">
        <Link to={changePath(row.id)}>{row.organisation.name || 'Unnamed organisation'}</Link>
        <span className="block text-sm text-muted">
          {row.changedFields.map((field) => organisationChangeFields[field]).join(', ')}
        </span>
      </span>
    ),
  },
  {
    key: 'asked',
    header: 'Asked by',
    cell: (row) => (
      <span className="block whitespace-normal">
        {row.requestedBy.name ?? 'A former contact'}
        <span className="block text-sm text-muted">
          <AskedOn at={row.requestedAt} />
        </span>
      </span>
    ),
  },
  {
    key: 'state',
    header: 'Status',
    cell: (row) => <Tag tone={stateTones[row.state]}>{changeRequestStates[row.state]}</Tag>,
  },
];

function Changes() {
  const [shown, setShown] = useState<Shown>('pending');
  const { state, retry } = useLoad(loaders[shown]);
  return (
    <>
      <PageHeader
        title="Organisation changes"
        description="Changes applicants asked for to their organisation's name, type, address or website after applying. Approving one updates the record and its history."
      >
        <SectionNav />
      </PageHeader>
      <FormField id="change-state" label="Show">
        <Select
          className="max-w-64"
          value={shown}
          onChange={(event) => {
            setShown(event.currentTarget.value as Shown);
          }}
        >
          <option value="pending">Waiting for a decision</option>
          <option value="decided">Decided</option>
          <option value="all">All</option>
        </Select>
      </FormField>
      <WhenLoaded state={state} label="Loading the changes" retry={retry}>
        {({ requests, pending, truncated }) =>
          requests.length === 0 ? (
            <EmptyState
              title={shown === 'pending' ? 'Nothing waiting' : 'No changes'}
              headingLevel="h2"
            >
              <p>
                When an applicant asks to change their organisation&apos;s details after applying,
                the ask appears here.
              </p>
            </EmptyState>
          ) : (
            <>
              <p className="text-body text-muted">{pending} waiting for a decision.</p>
              {truncated === true ? (
                <Notice tone="warning" title="This list is cut short">
                  Only the {MAX_LISTED_CHANGE_REQUESTS} newest are listed below.
                  {shown === 'pending'
                    ? ' Decide some and the rest appear.'
                    : ' Open an organisation to see every change asked for it.'}
                </Notice>
              ) : null}
              <DataTable
                caption="Organisation changes"
                captionHidden
                columns={columns}
                rows={requests}
                rowKey={(row) => row.id}
              />
            </>
          )
        }
      </WhenLoaded>
    </>
  );
}

/** Every change asked for, waiting ones first. */
export default function ChangeRequestsPage() {
  return (
    <Needs permission="party.records.read">
      <Changes />
    </Needs>
  );
}
