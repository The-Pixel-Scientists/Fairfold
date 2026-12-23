// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own agent connections: which agents act for them, with what,
// and until when. Ending one needs no second sign-in, since it only ever
// takes access away.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  Notice,
  Panel,
  Tag,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { revokeMyAgentConnection } from '../contracts/index.ts';
import type { AgentConnection, MyConnections as MyConnectionsData } from '../contracts/index.ts';
import { loadMyConnections } from './loaders.ts';
import { ActionDialog, useChanges } from './parts.tsx';
import { connectionWords, formatDay } from './words.ts';

function Loaded({ data, reload }: { data: MyConnectionsData; reload: () => void }) {
  const { connections } = data;
  const titles = new Map(data.tools.map((tool) => [tool.name, tool.title]));
  const [ending, setEnding] = useState<AgentConnection | null>(null);
  const { send, failure, dialog } = useChanges(reload, () => {
    setEnding(null);
  });

  const columns: readonly Column<AgentConnection>[] = [
    {
      key: 'agent',
      header: 'Agent',
      rowHeader: true,
      cell: (row) => <span className="whitespace-normal">{row.client.name}</span>,
    },
    {
      key: 'tools',
      header: 'May use',
      cell: (row) => (
        <ul className="flex min-w-48 flex-col whitespace-normal">
          {row.tools.map((name) => (
            <li key={name}>{titles.get(name) ?? name}</li>
          ))}
          <li className="text-sm text-muted">
            {row.ceiling === 'personal' ? 'Including personal data' : 'No personal data'}
          </li>
        </ul>
      ),
    },
    { key: 'approved', header: 'Approved', cell: (row) => formatDay(row.createdAt) },
    {
      key: 'used',
      header: 'Last used',
      cell: (row) => (row.lastUsedAt === null ? 'Never' : formatDay(row.lastUsedAt)),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => {
        const { label, tone } = connectionWords(row);
        return <Tag tone={tone}>{label}</Tag>;
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (row) =>
        connectionWords(row).live && (
          <Button
            variant="dangerOutline"
            aria-label={`End your connection to ${row.client.name} approved on ${formatDay(row.createdAt)}`}
            onClick={() => {
              setEnding(row);
            }}
          >
            End
          </Button>
        ),
    },
  ];

  return (
    <>
      {failure !== null && (
        <Notice tone="danger" title="That did not work">
          <p>{failure}</p>
        </Notice>
      )}
      <DataTable
        caption="Your agent connections, one row for each connection, newest first"
        captionHidden
        columns={columns}
        rows={connections}
        rowKey={(row) => row.id}
        empty={
          <EmptyState title="You have not connected an agent">
            <p>
              When an AI agent your organisation has registered asks to connect, you choose what it
              may use. It then reads for you, with only what you can already see, for up to 90 days.
            </p>
          </EmptyState>
        }
      />
      <ActionDialog
        open={ending !== null}
        onClose={() => {
          setEnding(null);
        }}
        title="End this connection?"
        description={
          ending === null
            ? undefined
            : `${ending.client.name} stops working for you at once. You can connect it again if you still need it.`
        }
        submit="End connection"
        variant="danger"
        fields={[]}
        action={() =>
          ending === null
            ? Promise.resolve()
            : send(() => call(revokeMyAgentConnection, { params: { connectionId: ending.id } }))
        }
      />
      {dialog}
    </>
  );
}

/** The connections the signed-in member has made, for anyone whose role lets them connect an agent. */
export function MyConnections() {
  const { state, retry } = useLoad(loadMyConnections);
  return (
    <Panel title="Your agent connections">
      <WhenLoaded state={state} label="Loading your agent connections" retry={retry}>
        {(data) => <Loaded data={data} reload={retry} />}
      </WhenLoaded>
    </Panel>
  );
}
