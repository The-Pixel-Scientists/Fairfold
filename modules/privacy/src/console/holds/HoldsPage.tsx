// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Select,
  Tag,
  useNavigate,
  ClearList,
  useAnnounceFound,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { holdStates, listLegalHolds } from '../../contracts/index.ts';
import type { LegalHoldQuery } from '../../contracts/index.ts';
import { usePages, useZone } from '../hooks.ts';
import { Reading } from '../parts.tsx';
import { viewPath } from '../paths.ts';
import {
  formatDate,
  foundWords,
  holdReasonWords,
  holdStateWords,
  holdTone,
  todayIn,
} from '../words.ts';
import { PrivacySections } from '../PrivacySections.tsx';
import { HoldDialog } from './HoldDialog.tsx';

/** Every legal hold, the soonest review first and lifted ones last. */
export function HoldsPage() {
  const zone = useZone();
  const navigate = useNavigate();
  const [state, setState] = useState('open');
  const [placing, setPlacing] = useState(false);
  const pages = usePages(
    (cursor) =>
      call(listLegalHolds, {
        query: {
          ...(state === '' ? {} : { state: state as NonNullable<LegalHoldQuery['state']> }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      }).then(({ holds, nextCursor }) => ({ items: holds, next: nextCursor })),
    state,
  );
  const found = pages.state.status === 'ready' ? pages.state.value : null;
  useAnnounceFound(
    found,
    state,
    found && foundWords(found.items.length, found.next !== null, 'hold', 'holds'),
  );
  const place = () => {
    setPlacing(true);
  };

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Legal holds"
        description="People whose records must stay as they are, because a claim, an investigation or a regulator needs them. Nobody can erase a person on hold."
        actions={
          <Button variant="primary" onClick={place}>
            Place hold
          </Button>
        }
      >
        <PrivacySections current="holds" />
      </PageHeader>
      <form
        role="search"
        aria-label="Filter holds"
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <label className="flex flex-col gap-1 text-sm font-medium text-muted">
          Status
          <Select
            value={state}
            onChange={(event) => {
              setState(event.target.value);
            }}
          >
            <option value="">All statuses</option>
            {holdStates.map((value) => (
              <option key={value} value={value}>
                {value === 'open' ? 'Open, review due or not' : holdStateWords[value]}
              </option>
            ))}
          </Select>
        </label>
      </form>
      <Reading state={pages.state} label="Loading legal holds" retry={pages.reload}>
        {({ items, next }) => (
          <>
            <DataTable
              caption="Legal holds"
              captionHidden
              rows={items}
              rowKey={(row) => row.id}
              columns={[
                {
                  key: 'person',
                  header: 'Person',
                  rowHeader: true,
                  cell: (row) => (
                    <Link to={viewPath('hold', row.id)} className="font-medium text-ink underline">
                      {row.personName ?? 'Name not on record'}
                    </Link>
                  ),
                },
                { key: 'reason', header: 'Reason', cell: (row) => holdReasonWords[row.reason] },
                {
                  key: 'placed',
                  header: 'Placed',
                  cell: (row) => formatDate(todayIn(row.placedAt, zone)),
                },
                {
                  key: 'review',
                  header: 'Look at it again',
                  cell: (row) => (row.state === 'lifted' ? 'No longer' : formatDate(row.reviewOn)),
                },
                {
                  key: 'state',
                  header: 'Status',
                  cell: (row) => <Tag tone={holdTone[row.state]}>{holdStateWords[row.state]}</Tag>,
                },
              ]}
              empty={
                <EmptyState
                  title={state === '' ? 'No legal holds yet' : 'No holds match'}
                  action={
                    // "Any status" is the filter that leaves nothing out.
                    state === '' ? undefined : (
                      <ClearList
                        onClear={() => {
                          setState('');
                        }}
                      />
                    )
                  }
                >
                  <p>
                    {state === ''
                      ? 'Place one when a claim or an investigation means a person’s records must not be erased.'
                      : 'Choose another status to see more.'}
                  </p>
                </EmptyState>
              }
            />
            {pages.moreFailed !== null && (
              <p role="alert" className="font-medium text-danger">
                {pages.moreFailed}
              </p>
            )}
            {next !== null && (
              <div>
                <Button onClick={pages.more} aria-disabled={pages.loadingMore || undefined}>
                  {pages.loadingMore ? 'Loading more holds' : 'Show more holds'}
                </Button>
              </div>
            )}
          </>
        )}
      </Reading>
      <HoldDialog
        open={placing}
        onClose={() => {
          setPlacing(false);
        }}
        onSaved={(hold) => {
          navigate(viewPath('hold', hold.id));
        }}
      />
    </div>
  );
}
