// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  DataTable,
  EmptyState,
  PageHeader,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { allowConnection, stopConnection } from '../contracts/index.ts';
import type { FunderConnection } from '../contracts/index.ts';
import { loadConnections } from './loaders.ts';
import { ConfirmDialog, Gate, LinkButton, None, RowButton, Said } from './Page.tsx';
import { PASSPORT_PATH, SHARES_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { formatDay } from './words.ts';

const columns: readonly Column<FunderConnection>[] = [
  { key: 'funder', header: 'Funder', rowHeader: true, cell: (row) => row.funder },
  {
    key: 'allowed',
    header: 'Can ask again',
    cell: (row) => (row.allowed ? <Tag tone="success">Yes</Tag> : <Tag>Stopped</Tag>),
  },
  { key: 'since', header: 'First opened', cell: (row) => formatDay(row.firstOpenedAt) },
  { key: 'shares', header: 'Shares', align: 'end', cell: (row) => row.shares },
  {
    key: 'last',
    header: 'Last shared',
    cell: (row) =>
      row.lastSharedAt === null ? <None words="Never" /> : formatDay(row.lastSharedAt),
  },
];

function Page() {
  const { state, retry } = useLoad(loadConnections);
  const mayDecide = useCan('passport.shares.approve');
  const [asked, setAsked] = useState<FunderConnection | null>(null);
  const [notice, setNotice] = useState('');
  const change: Column<FunderConnection> = {
    key: 'change',
    header: 'Change',
    cell: (row) => (
      <RowButton
        about={row.funder}
        onClick={() => {
          setAsked(row);
        }}
      >
        {row.allowed ? 'Stop sharing' : 'Allow again'}
      </RowButton>
    ),
  };
  return (
    <>
      <PageHeader
        title="Funders"
        description="Every funder whose request you have opened. One that can ask again needs no new code, but you still approve each share."
        breadcrumbs={[{ label: 'Organisation Profile', to: PASSPORT_PATH }, { label: 'Funders' }]}
      >
        <SectionNav />
      </PageHeader>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading funders" retry={retry}>
        {({ connections }) =>
          connections.length === 0 ? (
            <EmptyState
              title="No funders yet"
              action={<LinkButton to={SHARES_PATH}>Go to shares</LinkButton>}
            >
              <p>A funder is listed here once you have used a code it gave you.</p>
            </EmptyState>
          ) : (
            <DataTable
              caption="Funders"
              captionHidden
              columns={mayDecide ? [...columns, change] : columns}
              rows={connections}
              rowKey={(row) => row.id}
            />
          )
        }
      </WhenLoaded>
      {asked !== null && (
        <ConfirmDialog
          title={
            asked.allowed ? `Stop sharing with ${asked.funder}?` : `Allow ${asked.funder} again?`
          }
          description={
            asked.allowed
              ? 'They cannot ask you again, and anything waiting for you from them is refused. They keep what they already have.'
              : 'They can ask you again without a code. You still approve each share.'
          }
          submit={asked.allowed ? 'Stop sharing' : 'Allow again'}
          tone={asked.allowed ? 'danger' : 'primary'}
          action={async () => {
            await call(asked.allowed ? stopConnection : allowConnection, {
              params: { connectionId: asked.id },
            });
            setNotice(
              asked.allowed
                ? `${asked.funder} can no longer ask you.`
                : `${asked.funder} can ask you again.`,
            );
            setAsked(null);
            retry();
          }}
          onClose={() => {
            setAsked(null);
          }}
        />
      )}
    </>
  );
}

export default function FundersPage() {
  return (
    <Gate permission="passport.profile.read" title="Funders">
      <Page />
    </Gate>
  );
}
