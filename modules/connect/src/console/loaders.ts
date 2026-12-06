// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';

import { listClients, listEventTypes, listWebhooks } from '../contracts/index.ts';

/** Everything the page shows: clients, webhooks and the events a webhook may name. */
export async function loadIntegrations() {
  const [{ clients }, { webhooks }, { eventTypes }] = await Promise.all([
    call(listClients, {}),
    call(listWebhooks, {}),
    call(listEventTypes, {}),
  ]);
  return { clients, webhooks, eventTypes };
}

export type Integrations = Awaited<ReturnType<typeof loadIntegrations>>;
