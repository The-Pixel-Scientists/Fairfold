// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  DataTable,
  EmptyState,
  FormField,
  PageHeader,
  Select,
  Stats,
  useCan,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { requestStatuses } from '../contracts/index.ts';
import type { RequestStatus } from '../contracts/index.ts';
import { loadRequests } from './loaders.ts';
import { Gate, LinkButton, More } from './Page.tsx';
import { NEW_REQUEST_PATH, PASSPORT_PATH } from './paths.ts';
import { requestColumns } from './requestColumns.tsx';
import { SectionNav } from './SectionNav.tsx';
import { usePages } from './usePages.ts';
import { requestStatusWords } from './words.ts';

function Page() {
  // As on the overview: an organisation is chosen from the shared record.
  const [manage, reads] = [useCan('passport.requests.manage'), useCan('party.records.read')];
  const ask = manage && reads;
  const [status, setStatus] = useState<RequestStatus | null>(null);
  const { state, items, more, retry } = usePages(loadRequests, status);
  return (
    <>
      <PageHeader
        title="Profiles we asked for"
        description="What you asked organisations for, and what came back. You keep the copy you were given, whatever they change later."
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Profiles we asked for' },
        ]}
        actions={
          ask && (
            <LinkButton to={NEW_REQUEST_PATH} variant="primary">
              Ask for a profile
            </LinkButton>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <FormField id="status" label="Status">
        <Select
          className="max-w-60"
          value={status ?? ''}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setStatus(requestStatuses.find((known) => known === value) ?? null);
          }}
        >
          <option value="">Every status</option>
          {requestStatuses.map((value) => (
            <option key={value} value={value}>
              {requestStatusWords[value].label}
            </option>
          ))}
        </Select>
      </FormField>
      <WhenLoaded state={state} label="Loading requests" retry={retry}>
        {({ counts }) =>
          items.length === 0 && status === null ? (
            <EmptyState
              title="You have not asked for a profile yet"
              {...(ask && {
                action: <LinkButton to={NEW_REQUEST_PATH}>Ask for a profile</LinkButton>,
              })}
            >
              <p>
                Ask an organisation once and it sends the details, people and policies it already
                keeps, instead of typing them again.
              </p>
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-4">
              <Stats
                label="Requests by status"
                items={counts
                  .filter(({ count }) => count > 0)
                  .map((row) => ({
                    label: requestStatusWords[row.status].label,
                    value: formatNumber(row.count),
                  }))}
              />
              <DataTable
                caption="Requests, newest first"
                captionHidden
                columns={requestColumns}
                rows={items}
                rowKey={(row) => row.id}
                empty="None at this status."
              />
              {more !== null && (
                <More pending={more.pending} problem={more.problem} onMore={more.read} />
              )}
            </div>
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function RequestsPage() {
  return (
    <Gate permission="passport.received.read" title="Profiles we asked for">
      <Page />
    </Gate>
  );
}
