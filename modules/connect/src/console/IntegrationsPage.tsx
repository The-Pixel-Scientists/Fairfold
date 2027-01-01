// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Integrations: the funder's API clients, webhooks and agent access on one
// page. Anyone who may view them sees what exists and what state it is in;
// someone who may set them up makes, revokes, pauses and removes them, and
// is asked to confirm it is them first. A client that may change records
// shows who approved that, and says so once they have left. A secret is shown once, straight
// after it is made, and never again. A member whose role lets them connect
// an AI agent sees their own connections here, whatever else they may see.

import { call } from '@pixel-scientists/domain/api';
import {
  AccessAdvice,
  Button,
  CheckboxGroup,
  DataTable,
  Dialog,
  EmptyState,
  FormField,
  Input,
  Link,
  Notice,
  PageHeader,
  PageHeading,
  Panel,
  Select,
  Tag,
  useCan,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { chosen } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  approveClientChanges,
  changesRecords,
  createClient,
  createClientSecret,
  createWebhook,
  removeWebhook,
  revokeClient,
  revokeClientSecret,
  rotateWebhookSecret,
  updateClient,
  updateWebhook,
} from '../contracts/index.ts';
import type { Client, Webhook } from '../contracts/index.ts';
import { AgentAccess } from './AgentAccess.tsx';
import { ClientFields, clientFields, clientFrom } from './ClientFields.tsx';
import { loadIntegrations, type Integrations } from './loaders.ts';
import { MyConnections } from './MyConnections.tsx';
import { MyDrafts } from './MyDrafts.tsx';
import { ActionDialog, problemWords, text, texts, useStepUp } from './parts.tsx';
import { ProposalsPanel } from './ProposalsPanel.tsx';
import { deliveriesPath } from './paths.ts';
import { eventWords, formatDay, formatMoment, permissionWords, statusWords } from './words.ts';

type Open =
  | { kind: 'client' }
  | { kind: 'webhook' }
  | { kind: 'revoke'; client: Client }
  | { kind: 'secret'; client: Client }
  | { kind: 'change'; client: Client }
  | { kind: 'approve'; client: Client }
  | { kind: 'remove'; webhook: Webhook }
  | null;

interface Shown {
  title: string;
  advice: string;
  value: string;
}

/** The secrets that still work, the oldest first. */
const liveSecrets = (client: Client): Client['secrets'] =>
  client.secrets
    .filter(({ revokedAt, expiresAt }) => revokedAt === null && Date.parse(expiresAt) > Date.now())
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

const changesARecord = (id: Client['permissions'][number]): boolean => changesRecords([id]);

function approvedWords({ name, at, active }: NonNullable<Client['changesApproved']>): string {
  const who = name ?? 'A team member';
  return `${who}${active ? '' : ', who is no longer active,'} approved its changes on ${formatDay(at)}`;
}

function WebhookFields({
  data,
  errorFor,
}: {
  data: Integrations;
  errorFor: (field: string) => string | undefined;
}) {
  const [events, setEvents] = useState<string[]>([]);
  return (
    <>
      <FormField label="API client" id="clientId" error={errorFor('clientId')}>
        <Select name="clientId" defaultValue="">
          <option value="">Choose a client</option>
          {data.clients
            .filter((client) => client.revokedAt === null)
            .map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
        </Select>
      </FormField>
      <FormField
        label="Web address"
        id="url"
        hint="Where to send events. It must start with https://."
        error={errorFor('url')}
      >
        <Input name="url" type="url" autoComplete="off" />
      </FormField>
      <CheckboxGroup
        legend="Events to send"
        id="eventTypes"
        name="eventTypes"
        values={events}
        onValuesChange={setEvents}
        options={data.eventTypes.map(({ name }) => ({ value: name, label: eventWords(name) }))}
        hint="Each message carries ids only. The receiver reads the details through the API."
        error={errorFor('eventTypes')}
      />
    </>
  );
}

interface LoadedProps {
  data: Integrations;
  reload: () => void;
  /** Shows a new secret. The page holds it, so it stays up while the lists are read again. */
  setShown: (shown: Shown) => void;
}

function Loaded({ data, reload, setShown }: LoadedProps) {
  const manage = useCan('connect.clients.manage');
  const stepUp = useStepUp();
  const zone = useTenantTimeZone();
  const [open, setOpen] = useState<Open>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const close = () => {
    setOpen(null);
  };
  const clientName = (id: string) =>
    data.clients.find((client) => client.id === id)?.name ?? 'A removed client';

  /** Runs a change from a row's button; says why if it fails, and reads the page again if it works. */
  async function act<T>(action: () => Promise<T>, then?: (value: T) => void) {
    setFailure(null);
    try {
      const value = await stepUp.run(action);
      if (value === null) return;
      then?.(value);
      reload();
    } catch (error) {
      setFailure(problemWords(error));
    }
  }

  /** Runs a form's change; a refusal is thrown to the form, and a cancelled step-up leaves it open. */
  async function send<T>(action: () => Promise<T>, then?: (value: T) => void) {
    const value = await stepUp.run(action);
    if (value === null) return;
    then?.(value);
    close();
    reload();
  }

  const clientColumns: readonly Column<Client>[] = [
    {
      key: 'name',
      header: 'Client',
      rowHeader: true,
      cell: (row) => <span className="whitespace-normal">{row.name}</span>,
    },
    {
      key: 'may',
      header: 'What it may do',
      cell: (row) => (
        <ul className="flex min-w-48 flex-col whitespace-normal">
          {row.permissions.map((id) => (
            <li key={id}>{permissionWords(id)}</li>
          ))}
          <li className="text-sm text-muted">
            {row.ceiling === 'personal' ? 'Including personal data' : 'No personal data'}
          </li>
          <li className="text-sm text-muted">
            Up to {formatNumber(row.requestsPerMinute)} requests a minute
          </li>
          {row.changesApproved !== null && (
            <li className="text-sm text-muted">{approvedWords(row.changesApproved)}</li>
          )}
        </ul>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) =>
        row.revokedAt !== null ? (
          <Tag tone="neutral">Revoked</Tag>
        ) : liveSecrets(row).length === 0 ? (
          <Tag tone="warning">Needs a secret</Tag>
        ) : row.changesApproved?.active === false ? (
          <Tag tone="warning">Needs approving again</Tag>
        ) : (
          <Tag tone="success">In use</Tag>
        ),
    },
    {
      key: 'used',
      header: 'Last used',
      cell: (row) => (row.lastUsedAt === null ? 'Never' : formatDay(row.lastUsedAt)),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: Client) =>
              row.revokedAt === null && (
                <span className="flex flex-wrap gap-2">
                  <Button
                    aria-label={`Make a secret for ${row.name}`}
                    onClick={() =>
                      void act(
                        () => call(createClientSecret, { params: { clientId: row.id } }),
                        ({ secret }) => {
                          setShown({
                            title: `Secret for ${row.name}`,
                            advice:
                              'Copy this secret into the client now. It is not shown again. It lasts 12 months.',
                            value: secret,
                          });
                        },
                      )
                    }
                  >
                    Make a secret
                  </Button>
                  {liveSecrets(row).length > 0 && (
                    <Button
                      aria-label={`Revoke a secret of ${row.name}`}
                      onClick={() => {
                        setOpen({ kind: 'secret', client: row });
                      }}
                    >
                      Revoke a secret
                    </Button>
                  )}
                  <Button
                    aria-label={`Change ${row.name}`}
                    onClick={() => {
                      setOpen({ kind: 'change', client: row });
                    }}
                  >
                    Change
                  </Button>
                  {row.changesApproved?.active === false && (
                    <Button
                      aria-label={`Approve again what ${row.name} may change`}
                      onClick={() => {
                        setOpen({ kind: 'approve', client: row });
                      }}
                    >
                      Approve again
                    </Button>
                  )}
                  <Button
                    variant="dangerOutline"
                    aria-label={`Revoke ${row.name}`}
                    onClick={() => {
                      setOpen({ kind: 'revoke', client: row });
                    }}
                  >
                    Revoke
                  </Button>
                </span>
              ),
          } satisfies Column<Client>,
        ]
      : []),
  ];

  const webhookColumns: readonly Column<Webhook>[] = [
    {
      key: 'url',
      header: 'Sends to',
      rowHeader: true,
      cell: (row) => <span className="break-all whitespace-normal">{row.url}</span>,
    },
    { key: 'client', header: 'Client', cell: (row) => clientName(row.clientId) },
    {
      key: 'events',
      header: 'Events',
      cell: (row) => (
        <ul className="flex min-w-48 flex-col whitespace-normal">
          {row.eventTypes.map((name) => (
            <li key={name}>{eventWords(name)}</li>
          ))}
        </ul>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => <Tag tone={statusWords[row.status].tone}>{statusWords[row.status].label}</Tag>,
    },
    {
      key: 'log',
      header: 'Log',
      cell: (row) => (
        <Link to={deliveriesPath(row.id)} aria-label={`Deliveries to ${row.url}`}>
          Deliveries
        </Link>
      ),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: Webhook) => {
              const stopped = row.status === 'paused' || row.status === 'disabled';
              // The button's name starts with the words on it, so speaking them finds it.
              const secret =
                row.secretRotatedAt === null ? 'Make a signing secret' : 'New signing secret';
              return (
                <span className="flex flex-wrap gap-2">
                  <Button
                    aria-label={`${secret} for ${row.url}`}
                    onClick={() =>
                      void act(
                        () => call(rotateWebhookSecret, { params: { webhookId: row.id } }),
                        ({ secret }) => {
                          setShown({
                            title: 'Signing secret',
                            advice:
                              'Copy this secret into the receiver now, so it can check each message is yours. It is not shown again. The secret before it still works for 24 hours.',
                            value: secret,
                          });
                        },
                      )
                    }
                  >
                    {secret}
                  </Button>
                  <Button
                    aria-label={`${stopped ? 'Start sending to' : 'Pause'} ${row.url}`}
                    onClick={() =>
                      void act(() =>
                        call(
                          updateWebhook,
                          {
                            params: { webhookId: row.id },
                            body: { url: row.url, eventTypes: row.eventTypes, paused: !stopped },
                          },
                          { openedAt: row.updatedAt },
                        ),
                      )
                    }
                  >
                    {stopped ? 'Start sending' : 'Pause'}
                  </Button>
                  <Button
                    variant="dangerOutline"
                    aria-label={`Remove ${row.url}`}
                    onClick={() => {
                      setOpen({ kind: 'remove', webhook: row });
                    }}
                  >
                    Remove
                  </Button>
                </span>
              );
            },
          } satisfies Column<Webhook>,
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
        title="API clients"
        actions={
          manage && (
            <Button
              onClick={() => {
                setOpen({ kind: 'client' });
              }}
            >
              New API client
            </Button>
          )
        }
      >
        <DataTable
          caption="API clients, one row for each client"
          captionHidden
          columns={clientColumns}
          rows={data.clients}
          rowKey={(row) => row.id}
          empty={
            <EmptyState title="No API clients yet">
              <p>
                An API client is one of your own systems, such as a finance system or a data
                warehouse, using Fairfold. It reads and changes only what you allow, and it can
                never award, pay or decide.
              </p>
            </EmptyState>
          }
        />
      </Panel>
      <Panel
        title="Webhooks"
        actions={
          manage &&
          data.clients.some((client) => client.revokedAt === null) && (
            <Button
              onClick={() => {
                setOpen({ kind: 'webhook' });
              }}
            >
              New webhook
            </Button>
          )
        }
      >
        <DataTable
          caption="Webhooks, one row for each address"
          captionHidden
          columns={webhookColumns}
          rows={data.webhooks}
          rowKey={(row) => row.id}
          empty={
            <EmptyState title="No webhooks yet">
              <p>
                A webhook tells one of your systems when something happens, such as a decision being
                released. Make an API client first, then add a webhook for it.
              </p>
            </EmptyState>
          }
        />
      </Panel>

      <ActionDialog
        open={open?.kind === 'client'}
        onClose={close}
        title="New API client"
        description="You make its secret next. The client can then do what you choose here, and nothing else."
        submit="Make client"
        fields={clientFields}
        action={(form) => send(() => call(createClient, { body: clientFrom(form) }))}
      >
        {(errorFor) => <ClientFields errorFor={errorFor} />}
      </ActionDialog>
      {open?.kind === 'change' && (
        <ActionDialog
          open
          onClose={close}
          title={`Change ${open.client.name}`}
          description="This counts from the client's next request. If you change what it may do, you approve its changes and the audit log names you beside them."
          submit="Save client"
          fields={clientFields}
          record={open.client}
          action={(form, opened) =>
            send(() =>
              opened((options) =>
                call(
                  updateClient,
                  { params: { clientId: open.client.id }, body: clientFrom(form) },
                  options,
                ),
              ),
            )
          }
        >
          {(errorFor) => <ClientFields errorFor={errorFor} client={open.client} />}
        </ActionDialog>
      )}
      {open?.kind === 'approve' && (
        <ActionDialog
          open
          onClose={close}
          title={`Approve what ${open.client.name} may change?`}
          description="Whoever approved this has left your team or been suspended. Read the list, then approve it in your own name. The audit log names you beside each change the client makes from now on."
          submit="Approve"
          fields={[]}
          action={() =>
            send(() => call(approveClientChanges, { params: { clientId: open.client.id } }))
          }
        >
          {() => (
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {open.client.permissions.filter(changesARecord).map((id) => (
                <li key={id}>{permissionWords(id)}</li>
              ))}
            </ul>
          )}
        </ActionDialog>
      )}
      <ActionDialog
        open={open?.kind === 'webhook'}
        onClose={close}
        title="New webhook"
        description="You make its signing secret next. Nothing is sent until it has one."
        submit="Make webhook"
        fields={['clientId', 'url', 'eventTypes']}
        action={(form) =>
          send(() =>
            call(createWebhook, {
              body: {
                clientId: text(form, 'clientId'),
                url: text(form, 'url').trim(),
                eventTypes: texts(form, 'eventTypes'),
              },
            }),
          )
        }
      >
        {(errorFor) => <WebhookFields data={data} errorFor={errorFor} />}
      </ActionDialog>
      <ActionDialog
        open={open?.kind === 'revoke'}
        onClose={close}
        title="Revoke this API client?"
        description={
          open?.kind === 'revoke'
            ? `${open.client.name} stops working at once, with its secrets and its webhooks. This cannot be undone.`
            : undefined
        }
        submit="Revoke client"
        variant="danger"
        fields={[]}
        action={() =>
          open?.kind === 'revoke'
            ? send(() => call(revokeClient, { params: { clientId: open.client.id } }))
            : Promise.resolve()
        }
      />
      {open?.kind === 'secret' && (
        <ActionDialog
          open
          onClose={close}
          title={`Revoke a secret of ${open.client.name}`}
          description={
            liveSecrets(open.client).length === 1
              ? 'It is the only one the client has. The client stops within 15 minutes, until you make another secret and put it there.'
              : 'Whatever still uses it stops within 15 minutes. The other secret goes on working, so move the client to that one first.'
          }
          submit="Revoke secret"
          variant="danger"
          fields={['secretId']}
          action={async (form) => {
            const secretId = chosen('secretId', text(form, 'secretId'), 'Choose a secret.');
            await send(() =>
              call(revokeClientSecret, { params: { clientId: open.client.id, secretId } }),
            );
          }}
        >
          {(errorFor) => (
            <FormField label="Secret" id="secretId" error={errorFor('secretId')}>
              <Select name="secretId" defaultValue="">
                <option value="">Choose a secret</option>
                {liveSecrets(open.client).map(({ id, createdAt, expiresAt }) => (
                  <option key={id} value={id}>
                    {`Made ${formatMoment(createdAt, zone)}, lasts until ${formatDay(expiresAt)}`}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
        </ActionDialog>
      )}
      <ActionDialog
        open={open?.kind === 'remove'}
        onClose={close}
        title="Remove this webhook?"
        description="Nothing more is sent to this address. This cannot be undone."
        submit="Remove webhook"
        variant="danger"
        fields={[]}
        action={() =>
          open?.kind === 'remove'
            ? send(() => call(removeWebhook, { params: { webhookId: open.webhook.id } }))
            : Promise.resolve()
        }
      />
      {stepUp.dialog}
    </>
  );
}

const DESCRIPTION =
  'Let your own systems use Fairfold and hear when something happens. Each client reads and changes only what you choose, and every message is signed.';
const MEMBER_DESCRIPTION =
  'The AI agents that work in Fairfold for you. Each one sees only what you can already see, and changes nothing unless a person says yes.';

/**
 * The funder's API clients, webhooks and agent access, and the member's own
 * agent connections. Each part is asked of the server only for someone who
 * may see it, and someone who may see none of it is told so.
 */
export default function IntegrationsPage() {
  const reads = useCan('connect.clients.read');
  const connects = useCan('connect.agents.authorise');
  const decides = useCan('connect.proposals.decide');
  if (!reads && !connects && !decides) {
    return (
      <div className="flex flex-col gap-stack">
        <PageHeading>Integrations</PageHeading>
        <EmptyState title="You cannot see integrations">
          <AccessAdvice>
            Ask an administrator at your organisation to give you access to Integrations.
          </AccessAdvice>
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader title="Integrations" description={reads ? DESCRIPTION : MEMBER_DESCRIPTION} />
      {decides && <ProposalsPanel />}
      {reads && <Integrations />}
      {reads && <AgentAccess />}
      {connects && <MyConnections />}
      {connects && <MyDrafts />}
    </div>
  );
}

function Integrations() {
  const { state, retry } = useLoad(loadIntegrations);
  const [shown, setShown] = useState<Shown | null>(null);
  return (
    <>
      <WhenLoaded state={state} label="Loading integrations" retry={retry}>
        {(data) => <Loaded data={data} reload={retry} setShown={setShown} />}
      </WhenLoaded>
      <Dialog
        open={shown !== null}
        onOpenChange={(next) => {
          if (!next) setShown(null);
        }}
        title={shown?.title ?? 'Secret'}
        description={shown?.advice}
        actions={
          <Button
            variant="primary"
            data-autofocus
            onClick={() => {
              setShown(null);
            }}
          >
            I have copied it
          </Button>
        }
      >
        <FormField label="Secret" id="shown-secret">
          <Input readOnly value={shown?.value ?? ''} className="font-mono" />
        </FormField>
      </Dialog>
    </>
  );
}
