// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = '2026-11-01T09:00:00.000Z';
const CLIENT = uuid(1);
const WEBHOOK = uuid(2);

const client = {
  id: CLIENT,
  name: 'Synthetic finance system',
  permissions: ['grants.applications.read'],
  ceiling: 'internal',
  lastUsedAt: null,
  revokedAt: null,
  createdAt: stamp,
  updatedAt: stamp,
  secrets: [],
};

const webhook = {
  id: WEBHOOK,
  clientId: CLIENT,
  url: 'https://hooks.example.org/fairfold',
  eventTypes: ['grants.decision_released.v1'],
  status: 'needs_secret',
  secretRotatedAt: null,
  disabledAt: null,
  createdAt: stamp,
  updatedAt: stamp,
};

const api = {
  clients: 'GET /console/api-clients',
  webhooks: 'GET /console/webhooks',
  events: 'GET /console/webhook-event-types',
  secret: `POST /console/api-clients/${CLIENT}/secrets`,
  createClient: 'POST /console/api-clients',
};

const session = (options: Parameters<typeof consoleSession>[0] = {}) => ({
  'GET /auth/session': ok(consoleSession({ modules: ['grants', 'connect'], ...options })),
});

const reads = (clients: unknown[] = [client], webhooks: unknown[] = [webhook]) => ({
  [api.clients]: ok({ clients }),
  [api.webhooks]: ok({ webhooks }),
  [api.events]: ok({
    eventTypes: [{ name: 'grants.decision_released.v1', read: 'grants.applications.read' }],
  }),
});

describe('the integrations page', () => {
  it('lists clients and webhooks with their state, in plain words', async () => {
    stubApi({ ...session({ roles: ['tenant_admin'] }), ...reads() });
    openConsole('/northfield/integrations');

    expect(await screen.findByRole('heading', { level: 1, name: 'Integrations' })).toBeTruthy();
    const clients = await screen.findByRole('table', { name: /API clients/ });
    expect(clients.textContent).toContain('Synthetic finance system');
    expect(clients.textContent).toContain('Needs a secret');
    expect(clients.textContent).toContain('No personal data');
    const webhooks = screen.getByRole('table', { name: /Webhooks/ });
    expect(webhooks.textContent).toContain('https://hooks.example.org/fairfold');
    expect(webhooks.textContent).toContain('Grants: decision released (version 1)');
    expect(webhooks.textContent).toContain('Needs a signing secret');
  });

  it('shows a new secret once, straight after it is made', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads(),
      [api.secret]: ok({
        id: uuid(3),
        createdAt: stamp,
        expiresAt: '2027-11-01T09:00:00.000Z',
        revokedAt: null,
        secret: 'fcs_synthetic-secret-value',
      }),
    });
    openConsole('/northfield/integrations');

    await user.click(
      await screen.findByRole('button', { name: 'Make a secret for Synthetic finance system' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Secret for Synthetic finance system',
    });
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Secret' }).value).toBe(
      'fcs_synthetic-secret-value',
    );
    expect(dialog.textContent).toContain('It is not shown again');
    await user.click(within(dialog).getByRole('button', { name: 'I have copied it' }));
    expect(screen.queryByText('fcs_synthetic-secret-value')).toBeNull();
  });

  it('sends a new client with what it may read', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads([], []),
      [api.createClient]: { status: 201, body: client },
    });
    openConsole('/northfield/integrations');

    await user.click(await screen.findByRole('button', { name: 'New API client' }));
    const dialog = await screen.findByRole('dialog', { name: 'New API client' });
    await user.type(within(dialog).getByRole('textbox', { name: /Name/ }), 'Synthetic warehouse');
    await user.click(within(dialog).getByRole('checkbox', { name: /applications/i }));
    await user.click(within(dialog).getByRole('button', { name: 'Make client' }));

    const request = sent.find((entry) => entry.key === api.createClient);
    expect(request?.body).toMatchObject({
      name: 'Synthetic warehouse',
      permissions: ['grants.applications.read'],
      ceiling: 'internal',
    });
  });

  it('shows nothing of it to someone without access', async () => {
    const sent = stubApi({ ...session(), ...reads() });
    openConsole('/northfield/integrations');

    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(sent.map((entry) => entry.key)).not.toContain(api.clients);
  });
});
