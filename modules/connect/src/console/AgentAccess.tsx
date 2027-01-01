// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Agent access, for the people who look after Integrations (ADR 0048,
// ADR 0056): whether it is on, the address to give an agent, the tools an
// agent may be granted, the agents the funder has registered, and every
// member's connections. Each change asks for a recent sign-in. An agent
// has no secret, so nothing here is shown once and hidden again.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Notice,
  Panel,
  SummaryList,
  Tag,
  Textarea,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { keepingOthers, type OpenedAt } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  DEFAULT_AGENT_CALLS_PER_HOUR,
  MAX_AGENT_CALLS_PER_HOUR,
  createAgentClient,
  getAgentAccess,
  setAgentLimit,
  removeAgentClient,
  revokeAgentConnection,
  setAgentAccess,
  setAgentTool,
} from '../contracts/index.ts';
import type {
  AgentAccessState,
  AgentClient,
  AgentConnection,
  AgentTool,
} from '../contracts/index.ts';
import { loadAgentAccess, type AgentAccessData } from './loaders.ts';
import { ActionDialog, text, useChanges, wholeNumber } from './parts.tsx';
import { connectionWords, formatDay, moduleWords, toolTitles, workWords } from './words.ts';

type Open =
  | { kind: 'switch'; on: boolean }
  | { kind: 'personal'; tool: AgentTool }
  | { kind: 'register' }
  | { kind: 'remove'; client: AgentClient }
  | { kind: 'limit'; client: AgentClient }
  | { kind: 'end'; connection: AgentConnection }
  | null;

/** The addresses a person typed, one on each line. */
const lines = (value: string): string[] =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

const copyOf = ({ updatedAt }: { readonly updatedAt?: string | undefined }) => ({
  updatedAt: updatedAt ?? null,
});

/** The switch is kept with the rules for proposed changes, which a colleague may have saved since. */
const saveAccess = keepingOthers<AgentAccessState, { enabled: boolean }>({
  load: () => call(getAgentAccess, {}),
  input: ({ enabled }) => ({ enabled }),
  send: (body, options) => call(setAgentAccess, { body }, options),
});

/** Whether an agent can use the tool now: one that carries personal data needs it allowed as well. */
const usable = (tool: AgentTool): boolean =>
  tool.enabled && (tool.carries === 'internal' || tool.personal);

function Loaded({ data, reload }: { data: AgentAccessData; reload: () => void }) {
  const { access, names } = data;
  const manage = useCan('connect.clients.manage');
  const [open, setOpen] = useState<Open>(null);
  const close = () => {
    setOpen(null);
  };
  const { act, send, failure, dialog } = useChanges(reload, close);
  const titles = toolTitles(access.tools);

  const switchTool = (
    tool: AgentTool,
    enabled: boolean,
    personal: boolean,
    options: OpenedAt = tool.updatedAt === undefined ? {} : { openedAt: tool.updatedAt },
  ) => call(setAgentTool, { body: { tool: tool.name, enabled, personal } }, options);

  const toolColumns: readonly Column<AgentTool>[] = [
    {
      key: 'tool',
      header: 'Tool',
      rowHeader: true,
      cell: (row) => <span className="whitespace-normal">{row.title}</span>,
    },
    { key: 'does', header: 'What it does', cell: (row) => workWords[row.does] },
    { key: 'module', header: 'Part of', cell: (row) => moduleWords(row.module) },
    {
      key: 'carries',
      header: 'Carries',
      cell: (row) => (row.carries === 'personal' ? 'Personal data' : 'No personal data'),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) =>
        usable(row) ? (
          <Tag tone="success">On</Tag>
        ) : row.enabled ? (
          <Tag tone="warning">Needs personal data allowed</Tag>
        ) : (
          <Tag tone="neutral">Off</Tag>
        ),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: AgentTool) => (
              <span className="flex flex-wrap gap-2">
                {!usable(row) && (
                  <Button
                    aria-label={`Switch on ${row.title}`}
                    onClick={() => {
                      if (row.carries === 'personal') setOpen({ kind: 'personal', tool: row });
                      else void act(() => switchTool(row, true, false));
                    }}
                  >
                    Switch on
                  </Button>
                )}
                {row.enabled && (
                  <Button
                    aria-label={`Switch off ${row.title}`}
                    onClick={() => void act(() => switchTool(row, false, false))}
                  >
                    Switch off
                  </Button>
                )}
              </span>
            ),
          } satisfies Column<AgentTool>,
        ]
      : []),
  ];

  const clientColumns: readonly Column<AgentClient>[] = [
    {
      key: 'name',
      header: 'Agent',
      rowHeader: true,
      cell: (row) => <span className="whitespace-normal">{row.name}</span>,
    },
    {
      key: 'id',
      header: 'Client ID',
      cell: (row) => (
        <span className="font-mono text-sm break-all whitespace-normal">{row.id}</span>
      ),
    },
    {
      key: 'addresses',
      header: 'Return addresses',
      cell: (row) => (
        <ul className="flex min-w-48 flex-col whitespace-normal">
          {row.redirectUris.map((address) => (
            <li key={address} className="break-all">
              {address}
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: 'limit',
      header: 'Limit',
      cell: (row) => `${formatNumber(row.callsPerHour)} tool calls an hour for each connection`,
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) =>
        row.removedAt === null ? (
          <Tag tone="success">Registered</Tag>
        ) : (
          <Tag tone="neutral">Removed</Tag>
        ),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: AgentClient) =>
              row.removedAt === null && (
                <span className="flex flex-wrap gap-2">
                  <Button
                    aria-label={`Change limit for ${row.name}`}
                    onClick={() => {
                      setOpen({ kind: 'limit', client: row });
                    }}
                  >
                    Change limit
                  </Button>
                  <Button
                    variant="dangerOutline"
                    aria-label={`Remove ${row.name}`}
                    onClick={() => {
                      setOpen({ kind: 'remove', client: row });
                    }}
                  >
                    Remove
                  </Button>
                </span>
              ),
          } satisfies Column<AgentClient>,
        ]
      : []),
  ];

  const connectionColumns: readonly Column<AgentConnection>[] = [
    {
      key: 'agent',
      header: 'Agent',
      rowHeader: true,
      cell: (row) => <span className="whitespace-normal">{row.client.name}</span>,
    },
    {
      key: 'member',
      header: 'Acts for',
      cell: (row) => (row.mine ? 'You' : (names.get(row.membershipId) ?? 'Another member')),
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
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: AgentConnection) =>
              connectionWords(row).live && (
                <Button
                  variant="dangerOutline"
                  aria-label={`End the connection to ${row.client.name} approved on ${formatDay(row.createdAt)}`}
                  onClick={() => {
                    setOpen({ kind: 'end', connection: row });
                  }}
                >
                  End
                </Button>
              ),
          } satisfies Column<AgentConnection>,
        ]
      : []),
  ];

  return (
    <>
      {failure !== null && (
        <Notice tone="danger" title="That did not work">
          <p>{failure}</p>
        </Notice>
      )}
      <Panel
        title="AI agents"
        actions={
          manage && (
            <Button
              onClick={() => {
                setOpen({ kind: 'switch', on: !access.enabled });
              }}
            >
              {access.enabled ? 'Switch off agent access' : 'Switch on agent access'}
            </Button>
          )
        }
      >
        <div className="flex flex-col gap-4">
          <p>
            An AI agent, such as an assistant your team uses, can read from Fairfold for a member
            who approves it. It uses only the tools you switch on, sees only what that member can
            already see, and changes nothing by itself: a change it proposes waits for a person to
            decide. Every call is in the audit log.
          </p>
          <SummaryList
            items={[
              {
                term: 'Agent access',
                value: access.enabled ? (
                  <Tag tone="success">On</Tag>
                ) : (
                  <Tag tone="neutral">Off</Tag>
                ),
              },
              {
                term: 'Server address',
                value: (
                  <span className="flex flex-col gap-1">
                    <span className="font-mono text-sm break-all">{access.endpoint}</span>
                    <span className="text-sm text-muted">
                      Give this address to the agent as its MCP server. It works for your
                      organisation only.
                    </span>
                  </span>
                ),
              },
            ]}
          />
        </div>
      </Panel>
      <Panel title="Agent tools">
        <DataTable
          caption="Agent tools, one row for each tool"
          captionHidden
          columns={toolColumns}
          rows={access.tools}
          rowKey={(row) => row.name}
          empty={
            <EmptyState title="No tools to offer yet">
              <p>
                None of the tools switched on for your organisation has anything an agent can use.
              </p>
            </EmptyState>
          }
        />
      </Panel>
      <Panel
        title="Registered agents"
        actions={
          manage && (
            <Button
              onClick={() => {
                setOpen({ kind: 'register' });
              }}
            >
              Register an agent
            </Button>
          )
        }
      >
        <DataTable
          caption="Registered agents, one row for each agent"
          captionHidden
          columns={clientColumns}
          rows={access.clients}
          rowKey={(row) => row.id}
          empty={
            <EmptyState title="No agents registered yet">
              <p>
                Only an agent you register here can ask a member to connect. Register each one with
                the return address its maker gives you, then give the agent its client ID and the
                server address.
              </p>
            </EmptyState>
          }
        />
      </Panel>
      <Panel title="Agent connections">
        <DataTable
          caption="Agent connections, one row for each connection, newest first"
          captionHidden
          columns={connectionColumns}
          rows={access.connections}
          rowKey={(row) => row.id}
          empty={
            <EmptyState title="No connections yet">
              <p>
                A connection appears here when a member approves a registered agent. It lasts up to
                90 days, and you can end it at any time.
              </p>
            </EmptyState>
          }
        />
      </Panel>

      <ActionDialog
        open={open?.kind === 'switch'}
        onClose={close}
        title={
          open?.kind === 'switch' && !open.on
            ? 'Switch off agent access?'
            : 'Switch on agent access?'
        }
        description={
          open?.kind === 'switch' && !open.on
            ? 'Every agent stops at once. Connections are kept, and work again if you switch agent access back on before they lapse.'
            : 'Members whose role allows it can then connect an agent you have registered. An agent uses only the tools you switch on, and sees only what its member can see.'
        }
        submit={open?.kind === 'switch' && !open.on ? 'Switch off' : 'Switch on'}
        variant={open?.kind === 'switch' && !open.on ? 'danger' : 'primary'}
        fields={[]}
        action={() =>
          open?.kind === 'switch'
            ? send(() => saveAccess(access, { enabled: open.on }))
            : Promise.resolve()
        }
      />
      <ActionDialog
        open={open?.kind === 'personal'}
        onClose={close}
        title="Switch on a tool that carries personal data?"
        description={
          open?.kind === 'personal'
            ? open.tool.does === 'proposes'
              ? `An agent can ask for this change: ${open.tool.title.toLowerCase()}. What it proposes can hold names, contact details and other personal data, so the member must also agree to personal data for that connection. Nothing changes until a person who could make the change decides.`
              : `${open.tool.title} can show an agent names, contact details and other personal data that its member can already see. An agent gets them only when the member also agrees to personal data for that connection. Special category data never leaves.`
            : undefined
        }
        submit="Switch on tool"
        fields={[]}
        record={open?.kind === 'personal' ? copyOf(open.tool) : null}
        action={(_form, opened) =>
          open?.kind === 'personal'
            ? send(() => opened((options) => switchTool(open.tool, true, true, options)))
            : Promise.resolve()
        }
      />
      <ActionDialog
        open={open?.kind === 'register'}
        onClose={close}
        title="Register an agent"
        description="An agent has no secret. It is known by its client ID and may send a member back only to the addresses you list here."
        submit="Register agent"
        fields={['name', 'redirectUris', 'callsPerHour']}
        action={(form) =>
          send(() =>
            call(createAgentClient, {
              body: {
                name: text(form, 'name'),
                redirectUris: lines(text(form, 'redirectUris')),
                callsPerHour: wholeNumber(form, 'callsPerHour'),
              },
            }),
          )
        }
      >
        {(errorFor) => (
          <>
            <FormField
              label="Name"
              id="name"
              hint="What the agent is, as your members know it. Do not name a person."
              error={errorFor('name')}
            >
              <Input name="name" maxLength={100} autoComplete="off" />
            </FormField>
            <FormField
              label="Return addresses"
              id="redirectUris"
              hint="Up to 5, one on each line, exactly as the agent's maker gives them. Each starts with https://, or with http://localhost or http://127.0.0.1 for an agent on a member's own computer."
              error={errorFor('redirectUris')}
            >
              <Textarea name="redirectUris" rows={3} autoComplete="off" spellCheck={false} />
            </FormField>
            <CallsField errorFor={errorFor} value={DEFAULT_AGENT_CALLS_PER_HOUR} />
          </>
        )}
      </ActionDialog>
      {open?.kind === 'limit' && (
        <ActionDialog
          open
          onClose={close}
          title={`Change the limit for ${open.client.name}`}
          description="Each connection's calls in the last hour count against the new limit at once."
          submit="Save limit"
          fields={['callsPerHour']}
          record={copyOf(open.client)}
          action={(form, opened) =>
            send(() =>
              opened((options) =>
                call(
                  setAgentLimit,
                  {
                    params: { agentClientId: open.client.id },
                    body: { callsPerHour: wholeNumber(form, 'callsPerHour') },
                  },
                  options,
                ),
              ),
            )
          }
        >
          {(errorFor) => <CallsField errorFor={errorFor} value={open.client.callsPerHour} />}
        </ActionDialog>
      )}
      <ActionDialog
        open={open?.kind === 'remove'}
        onClose={close}
        title="Remove this agent?"
        description={
          open?.kind === 'remove'
            ? `${open.client.name} stops working at once, and every connection made through it ends. This cannot be undone.`
            : undefined
        }
        submit="Remove agent"
        variant="danger"
        fields={[]}
        action={() =>
          open?.kind === 'remove'
            ? send(() => call(removeAgentClient, { params: { agentClientId: open.client.id } }))
            : Promise.resolve()
        }
      />
      <ActionDialog
        open={open?.kind === 'end'}
        onClose={close}
        title="End this connection?"
        description={
          open?.kind === 'end'
            ? `${open.connection.client.name} stops working for this member at once. They can connect it again if they still need it.`
            : undefined
        }
        submit="End connection"
        variant="danger"
        fields={[]}
        action={() =>
          open?.kind === 'end'
            ? send(() =>
                call(revokeAgentConnection, { params: { connectionId: open.connection.id } }),
              )
            : Promise.resolve()
        }
      />
      {dialog}
    </>
  );
}

/** Agent access for someone who may read Integrations. Whoever may also see the team gets members' names. */
/** How many tool calls an hour each connection of an agent may make. */
function CallsField({
  errorFor,
  value,
}: {
  errorFor: (field: string) => string | undefined;
  value: number;
}) {
  return (
    <FormField
      label="Tool calls an hour, for each connection"
      id="callsPerHour"
      hint={`Up to ${formatNumber(MAX_AGENT_CALLS_PER_HOUR)}. A call over it is refused with a message the agent can pass on to its member.`}
      error={errorFor('callsPerHour')}
    >
      <Input
        name="callsPerHour"
        inputMode="numeric"
        defaultValue={String(value)}
        autoComplete="off"
        className="max-w-32"
      />
    </FormField>
  );
}

export function AgentAccess() {
  const { state, retry } = useLoad(loadAgentAccess, useCan('platform.members.manage'));
  return (
    <WhenLoaded state={state} label="Loading agent access" retry={retry}>
      {(data) => <Loaded data={data} reload={retry} />}
    </WhenLoaded>
  );
}
