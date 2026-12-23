// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What became of each message a webhook was sent: the event, every
// attempt with the receiver's status, and why one failed or was not sent.
// The log holds codes and ids only, never what the receiver said. Someone
// who may set integrations up can send a message again while its event is
// still kept.

import { call } from '@pixel-scientists/domain/api';
import {
  AccessAdvice,
  Button,
  DataTable,
  EmptyState,
  FormField,
  Notice,
  PageHeader,
  PageHeading,
  Panel,
  Select,
  Tag,
  useCan,
  useLoad,
  useParams,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useMemo, useState } from 'react';

import { deliveryStates, listDeliveries, resendDelivery } from '../contracts/index.ts';
import type { Delivery, DeliveryPage, DeliveryState, Webhook } from '../contracts/index.ts';
import { loadDeliveries } from './loaders.ts';
import { problemWords, useStepUp } from './parts.tsx';
import { INTEGRATIONS_PATH } from './paths.ts';
import { deliveryCodeWords, deliveryStateWords, eventWords, formatTime } from './words.ts';

const CRUMBS = [{ label: 'Integrations', to: INTEGRATIONS_PATH }];

interface LogProps {
  webhook: Webhook;
  first: DeliveryPage;
  state: DeliveryState | null;
}

function Log({ webhook, first, state }: LogProps) {
  const manage = useCan('connect.clients.manage');
  const stepUp = useStepUp();
  const [rows, setRows] = useState<readonly Delivery[]>(first.deliveries);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [failure, setFailure] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  async function older() {
    if (cursor === null) return;
    setFailure(null);
    try {
      const page = await call(listDeliveries, {
        params: { webhookId: webhook.id },
        query: { cursor, ...(state === null ? {} : { state }) },
      });
      setRows((shown) => [...shown, ...page.deliveries]);
      setCursor(page.nextCursor);
    } catch (error) {
      setFailure(problemWords(error));
    }
  }

  async function resend(row: Delivery) {
    setFailure(null);
    setSent(null);
    try {
      const again = await stepUp.run(() =>
        call(resendDelivery, { params: { webhookId: webhook.id, deliveryId: row.id } }),
      );
      if (again === null) return;
      setRows((shown) => shown.map((each) => (each.id === again.id ? again : each)));
      setSent(`${eventWords(row.eventType)} is waiting to be sent again.`);
    } catch (error) {
      setFailure(problemWords(error));
    }
  }

  const columns: readonly Column<Delivery>[] = [
    {
      key: 'event',
      header: 'Event',
      rowHeader: true,
      cell: (row) => (
        <span className="flex flex-col whitespace-normal">
          <span>{eventWords(row.eventType)}</span>
          <span className="font-mono text-sm break-all text-muted">{row.eventId}</span>
        </span>
      ),
    },
    { key: 'created', header: 'Happened', cell: (row) => formatTime(row.createdAt) },
    {
      key: 'state',
      header: 'Status',
      cell: (row) => (
        <span className="flex flex-col items-start gap-1 whitespace-normal">
          <Tag tone={deliveryStateWords[row.state].tone}>{deliveryStateWords[row.state].label}</Tag>
          {row.code !== null && <span className="text-sm">{deliveryCodeWords[row.code]}</span>}
          {row.state === 'pending' && row.nextAttemptAt !== null && (
            <span className="text-sm text-muted">Next try {formatTime(row.nextAttemptAt)}</span>
          )}
        </span>
      ),
    },
    {
      key: 'attempts',
      header: 'Attempts',
      cell: (row) =>
        row.attempts.length === 0 ? (
          row.state === 'pending' ? (
            'None yet'
          ) : (
            'None'
          )
        ) : (
          <ol className="flex min-w-56 flex-col whitespace-normal">
            {row.attempts.map((attempt) => (
              <li key={attempt.number}>
                {attempt.number}. {formatTime(attempt.at)}:{' '}
                {attempt.httpStatus === null
                  ? attempt.code === null
                    ? 'no answer'
                    : deliveryCodeWords[attempt.code].toLowerCase()
                  : `status ${String(attempt.httpStatus)}`}
                , {String(attempt.durationMs)} ms
              </li>
            ))}
          </ol>
        ),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: Delivery) =>
              row.state !== 'pending' && (
                <Button
                  aria-label={`Send again: ${eventWords(row.eventType)} from ${formatTime(row.createdAt)}`}
                  onClick={() => void resend(row)}
                >
                  Send again
                </Button>
              ),
          } satisfies Column<Delivery>,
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
      {sent !== null && (
        <Notice tone="success" title="Queued to send again">
          <p>{sent}</p>
        </Notice>
      )}
      <DataTable
        caption="Deliveries, one row for each message, newest first"
        captionHidden
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        empty={
          <EmptyState title={state === null ? 'Nothing sent yet' : 'Nothing with this status'}>
            <p>
              A message appears here when one of this webhook's events happens. The log is kept for
              30 days.
            </p>
          </EmptyState>
        }
      />
      {cursor !== null && (
        <div>
          <Button onClick={() => void older()}>Show older deliveries</Button>
        </div>
      )}
      {stepUp.dialog}
    </>
  );
}

function Deliveries({ webhookId }: { webhookId: string }) {
  const [state, setState] = useState<DeliveryState | null>(null);
  const key = useMemo(() => ({ webhookId, state }), [webhookId, state]);
  const { state: loaded, retry } = useLoad(loadDeliveries, key);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Webhook deliveries"
        description={
          loaded.status === 'ready' && loaded.value.webhook !== null ? (
            <span className="break-all">Sent to {loaded.value.webhook.url}</span>
          ) : undefined
        }
        breadcrumbs={CRUMBS}
      />
      <Panel>
        <div className="flex flex-col gap-4">
          <FormField label="Show" id="delivery-state" className="max-w-xs">
            <Select
              value={state ?? ''}
              onChange={(event) => {
                const chosen = deliveryStates.find((known) => known === event.target.value);
                setState(chosen ?? null);
              }}
            >
              <option value="">All deliveries</option>
              {deliveryStates.map((known) => (
                <option key={known} value={known}>
                  {deliveryStateWords[known].label}
                </option>
              ))}
            </Select>
          </FormField>
          <WhenLoaded state={loaded} label="Loading deliveries" retry={retry}>
            {({ webhook, page }) =>
              webhook === null ? (
                <EmptyState title="This webhook is not here">
                  <p>It may have been removed. Go back to Integrations to see the ones you have.</p>
                </EmptyState>
              ) : (
                // A new first page starts the list again.
                <Log
                  key={page.deliveries[0]?.id ?? 'none'}
                  webhook={webhook}
                  first={page}
                  state={state}
                />
              )
            }
          </WhenLoaded>
        </div>
      </Panel>
    </div>
  );
}

/** A webhook's delivery log, for someone who may read integrations. */
export default function DeliveriesPage() {
  const { webhookId } = useParams();
  if (!useCan('connect.clients.read') || webhookId === undefined) {
    return (
      <div className="flex flex-col gap-stack">
        <PageHeading>Webhook deliveries</PageHeading>
        <EmptyState title="You cannot see integrations">
          <AccessAdvice>
            Ask an administrator at your organisation to give you access to Integrations.
          </AccessAdvice>
        </EmptyState>
      </div>
    );
  }
  return <Deliveries webhookId={webhookId} />;
}
