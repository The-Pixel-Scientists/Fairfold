// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { leaveFor } from '../../../../modules/connect/src/console/leave.ts';

import { ok } from '../programme/fixtures.ts';
import { openedAts } from '../platform/settings/testing.ts';
import { consoleSession, problem, stale, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

vi.mock('../../../../modules/connect/src/console/leave.ts', () => ({ leaveFor: vi.fn() }));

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
  requestsPerMinute: 120,
  changesApproved: null,
  lastUsedAt: null,
  revokedAt: null,
  createdAt: stamp,
  updatedAt: stamp,
  secrets: [],
};

const changing = {
  ...client,
  name: 'Synthetic events system',
  permissions: ['engage.mailings.read', 'engage.events.manage'],
  ceiling: 'personal',
  changesApproved: { membershipId: uuid(12), name: 'Synthetic Member', at: stamp, active: true },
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

const AGENT = uuid(10);
const CONNECTION = uuid(11);
const MEMBERSHIP = uuid(12);
const DELIVERY = uuid(13);
const ENDPOINT = 'https://console.example.org/api/mcp/northfield';
const RETURN = 'https://agent.example/callback';
const CHALLENGE = 'A'.repeat(43);
const LIST = 'grants_list_submissions';
const READ = 'grants_read_submission';
const PROPOSE = 'grants_propose_submission_owner';

const tools = [
  {
    name: LIST,
    title: 'List submissions',
    module: 'grants',
    carries: 'internal',
    does: 'reads',
    enabled: true,
    personal: false,
  },
  {
    name: READ,
    title: 'Read a submission',
    module: 'grants',
    carries: 'personal',
    does: 'reads',
    enabled: false,
    personal: false,
  },
  {
    name: PROPOSE,
    title: "Change an application's owner",
    module: 'grants',
    carries: 'personal',
    does: 'proposes',
    enabled: false,
    personal: false,
  },
];

const agent = {
  id: AGENT,
  name: 'Synthetic assistant',
  redirectUris: [RETURN],
  callsPerHour: 200,
  removedAt: null,
  createdAt: stamp,
};

const connection = {
  id: CONNECTION,
  client: { id: AGENT, name: 'Synthetic assistant' },
  membershipId: MEMBERSHIP,
  mine: false,
  tools: [LIST],
  ceiling: 'internal',
  createdAt: stamp,
  lastUsedAt: null,
  expiresAt: '2999-01-30T09:00:00.000Z',
  revokedAt: null,
  revokeReason: null,
};

const access = (change: object = {}) => ({
  enabled: true,
  endpoint: ENDPOINT,
  tools,
  clients: [agent],
  connections: [connection],
  ...change,
});

const api = {
  access: 'GET /console/agent-access',
  setAccess: 'PUT /console/agent-access',
  setTool: 'PUT /console/agent-tools',
  registerAgent: 'POST /console/agent-clients',
  mine: 'GET /console/my-agent-connections',
  endMine: `POST /console/my-agent-connections/${CONNECTION}/revoke`,
  team: 'GET /console/team',
  consent: `GET /console/agent-consent?${new URLSearchParams({ clientId: AGENT, redirectUri: RETURN }).toString()}`,
  authorise: 'POST /console/agent-consent',
  deliveries: `GET /console/webhooks/${WEBHOOK}/deliveries`,
  resend: `POST /console/webhooks/${WEBHOOK}/deliveries/${DELIVERY}/resend`,
  clients: 'GET /console/api-clients',
  webhooks: 'GET /console/webhooks',
  events: 'GET /console/webhook-event-types',
  secret: `POST /console/api-clients/${CLIENT}/secrets`,
  createClient: 'POST /console/api-clients',
  updateClient: `PUT /console/api-clients/${CLIENT}`,
  approve: `POST /console/api-clients/${CLIENT}/approval`,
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
  ...agentReads(),
});

const mine = (connections: unknown[] = []) => ({
  [api.mine]: ok({
    connections,
    tools: tools.map(({ name, title, does }) => ({ name, title, does })),
  }),
  'GET /console/my-agent-drafts': ok({ drafts: [] }),
});

const agentReads = (change: object = {}) => ({
  'GET /console/agent-proposals/overview': ok({
    waiting: 2,
    endingSoon: 0,
    oldestWaitingAt: stamp,
    medianHours: null,
    months: [],
    agents: [],
  }),
  [api.access]: ok(access(change)),
  [api.team]: ok({
    members: [
      {
        id: MEMBERSHIP,
        name: 'Synthetic Member',
        email: 'member@example.org',
        roles: ['programme_manager'],
        status: 'active',
      },
    ],
    invitations: [],
  }),
  ...mine(),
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

  it('revokes one of the two secrets of a client, the older offered first', async () => {
    const user = userEvent.setup();
    const secret = (n: number, createdAt: string, revokedAt: string | null = null) => ({
      id: uuid(n),
      createdAt,
      expiresAt: '2099-01-30T09:00:00.000Z',
      revokedAt,
    });
    const revoke = `DELETE /console/api-clients/${CLIENT}/secrets/${uuid(71)}`;
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads([
        {
          ...client,
          secrets: [
            secret(70, '2026-03-01T09:00:00.000Z', stamp),
            secret(72, '2026-10-01T09:00:00.000Z'),
            secret(71, '2026-04-01T09:00:00.000Z'),
          ],
        },
      ]),
      [revoke]: { status: 204 },
    });
    openConsole('/northfield/integrations');

    await user.click(
      await screen.findByRole('button', { name: 'Revoke a secret of Synthetic finance system' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Revoke a secret of Synthetic finance system',
    });
    expect(dialog.textContent).toContain('The other secret goes on working');
    await user.click(within(dialog).getByRole('button', { name: 'Revoke secret' }));
    expect(within(dialog).getAllByText('Choose a secret.').length).toBeGreaterThan(0);
    const choices = within(dialog).getAllByRole('option');
    expect(choices.map((choice) => choice.textContent)).toEqual([
      'Choose a secret',
      'Made 1 April 2026 at 10:00am, lasts until 30 January 2099',
      'Made 1 October 2026 at 10:00am, lasts until 30 January 2099',
    ]);
    await user.selectOptions(within(dialog).getByLabelText('Secret'), uuid(71));
    await user.click(within(dialog).getByRole('button', { name: 'Revoke secret' }));
    await waitFor(() => {
      expect(sent.map(({ key }) => key)).toContain(revoke);
    });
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

  it('ticks what a client must read once a change is chosen, and sends both', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads([], []),
      [api.createClient]: { status: 201, body: changing },
    });
    openConsole('/northfield/integrations');

    await user.click(await screen.findByRole('button', { name: 'New API client' }));
    const dialog = await screen.findByRole('dialog', { name: 'New API client' });
    await user.type(within(dialog).getByRole('textbox', { name: /Name/ }), 'Synthetic events');
    const changes = within(dialog).getByRole('group', { name: 'What it may create and change' });
    expect(changes.textContent).toContain(
      'No client can award, pay, decide, delete a record or change who has access.',
    );
    await user.click(within(changes).getByRole('checkbox', { name: /change events/i }));
    await user.click(within(dialog).getByRole('button', { name: 'Make client' }));
    // Its events carry who came, so it is not made until it may use personal data.
    const problems = await within(dialog).findByRole('alert', { name: 'There is a problem' });
    expect(problems.textContent).toContain('What you chose to change carries personal data.');
    expect(sent.map((entry) => entry.key)).not.toContain(api.createClient);
    await user.click(within(dialog).getByRole('radio', { name: /^Personal data/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Make client' }));

    const request = sent.find((entry) => entry.key === api.createClient);
    expect(request?.body).toMatchObject({
      permissions: ['engage.mailings.read', 'engage.events.manage'],
    });
  });

  it('changes a client from what it has now', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads([changing], []),
      [api.updateClient]: ok(changing),
    });
    openConsole('/northfield/integrations');

    await user.click(await screen.findByRole('button', { name: 'Change Synthetic events system' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change Synthetic events system' });
    const limit = within(dialog).getByRole('textbox', { name: /Requests a minute/ });
    await user.clear(limit);
    await user.type(limit, '30');
    await user.click(within(dialog).getByRole('button', { name: 'Save client' }));

    expect(sent.find((entry) => entry.key === api.updateClient)?.body).toEqual({
      name: 'Synthetic events system',
      permissions: ['engage.mailings.read', 'engage.events.manage'],
      ceiling: 'personal',
      requestsPerMinute: 30,
    });
  });

  it('keeps what a colleague has changed about a client since until they save again', async () => {
    const user = userEvent.setup();
    let saves = 0;
    stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads([changing], []),
      [api.updateClient]: () => (saves++ === 0 ? stale : ok(changing)),
    });
    openConsole('/northfield/integrations');

    await user.click(await screen.findByRole('button', { name: 'Change Synthetic events system' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change Synthetic events system' });
    const limit = within(dialog).getByRole<HTMLInputElement>('textbox', {
      name: /Requests a minute/,
    });
    await user.clear(limit);
    await user.type(limit, '30');
    await user.click(within(dialog).getByRole('button', { name: 'Save client' }));

    expect(await within(dialog).findByText(staleProblem.detail)).toBeTruthy();
    expect(limit.value).toBe('30');
    await user.click(within(dialog).getByRole('button', { name: 'Save client' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(openedAts('PUT')).toEqual([stamp, null]);
  });

  it('says who approved what a client changes, and asks for it again once they have left', async () => {
    const user = userEvent.setup();
    const left = { ...changing, changesApproved: { ...changing.changesApproved, active: false } };
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads([left], []),
      [api.approve]: ok(changing),
    });
    openConsole('/northfield/integrations');

    const clients = await screen.findByRole('table', { name: /API clients/ });
    expect(clients.textContent).toContain(
      'Synthetic Member, who is no longer active, approved its changes on',
    );
    await user.click(
      screen.getByRole('button', { name: 'Approve again what Synthetic events system may change' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Approve what Synthetic events system may change?',
    });
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Make and change events, and record who was invited and who came']);
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    expect(sent.map((entry) => entry.key)).toContain(api.approve);
  });

  it('shows nothing of it to someone without access', async () => {
    const sent = stubApi({ ...session({ roles: ['reviewer'] }), ...reads() });
    openConsole('/northfield/integrations');

    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(sent.map((entry) => entry.key)).not.toContain(api.clients);
    expect(sent.map((entry) => entry.key)).not.toContain(api.mine);
  });

  it('links each webhook to its delivery log', async () => {
    stubApi({ ...session({ roles: ['tenant_admin'] }), ...reads() });
    openConsole('/northfield/integrations');

    const link = await screen.findByRole('link', {
      name: 'Deliveries to https://hooks.example.org/fairfold',
    });
    expect(link.getAttribute('href')).toBe(
      `/northfield/integrations/webhooks/${WEBHOOK}/deliveries`,
    );
  });
});

describe('agent access on the integrations page', () => {
  it('shows the switch, the address to give an agent, the tools, the agents and who is connected', async () => {
    stubApi({ ...session({ roles: ['tenant_admin'] }), ...reads() });
    openConsole('/northfield/integrations');

    const panel = await screen.findByRole('region', { name: 'AI agents' });
    expect(panel.textContent).toContain(ENDPOINT);
    expect(within(panel).getByRole('button', { name: 'Switch off agent access' })).toBeTruthy();
    const toolTable = screen.getByRole('table', { name: /Agent tools/ });
    expect(toolTable.textContent).toContain('List submissions');
    expect(toolTable.textContent).toContain('Personal data');
    expect(
      within(toolTable).getByRole('row', { name: /application's owner/ }).textContent,
    ).toContain('Asks for a change');
    const agents = screen.getByRole('table', { name: /Registered agents/ });
    expect(agents.textContent).toContain('Synthetic assistant');
    expect(agents.textContent).toContain(AGENT);
    expect(agents.textContent).toContain(RETURN);
    const connections = screen.getByRole('table', { name: /^Agent connections/ });
    expect(connections.textContent).toContain('Synthetic Member');
    expect(connections.textContent).toContain('List submissions');
    expect(connections.textContent).toContain('No personal data');
  });

  it('asks before a tool that carries personal data is switched on', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads(),
      [api.setTool]: ok({ ...tools[1], enabled: true, personal: true }),
    });
    openConsole('/northfield/integrations');

    await user.click(await screen.findByRole('button', { name: 'Switch on Read a submission' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Switch on a tool that carries personal data?',
    });
    expect(sent.map((entry) => entry.key)).not.toContain(api.setTool);
    await user.click(within(dialog).getByRole('button', { name: 'Switch on tool' }));

    const request = sent.find((entry) => entry.key === api.setTool);
    expect(request?.body).toEqual({ tool: READ, enabled: true, personal: true });
  });

  it('says what a tool that asks for a change can and cannot do, before it is switched on', async () => {
    const user = userEvent.setup();
    stubApi({ ...session({ roles: ['tenant_admin'] }), ...reads() });
    openConsole('/northfield/integrations');

    await user.click(
      await screen.findByRole('button', { name: "Switch on Change an application's owner" }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('decides');
  });

  it('registers an agent with its return addresses, one on each line', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads(),
      [api.registerAgent]: { status: 201, body: agent },
    });
    openConsole('/northfield/integrations');

    await user.click(await screen.findByRole('button', { name: 'Register an agent' }));
    const dialog = await screen.findByRole('dialog', { name: 'Register an agent' });
    await user.type(within(dialog).getByRole('textbox', { name: /Name/ }), 'Synthetic helper');
    await user.type(
      within(dialog).getByRole('textbox', { name: /Return addresses/ }),
      `${RETURN}{Enter}  http://localhost:8123/callback  {Enter}`,
    );
    await user.click(within(dialog).getByRole('button', { name: 'Register agent' }));

    const request = sent.find((entry) => entry.key === api.registerAgent);
    expect(request?.body).toEqual({
      name: 'Synthetic helper',
      redirectUris: [RETURN, 'http://localhost:8123/callback'],
      callsPerHour: 200,
    });
  });

  it('switches agent access off only after saying what stops', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...reads(),
      [api.setAccess]: ok({ enabled: false }),
    });
    openConsole('/northfield/integrations');

    await user.click(await screen.findByRole('button', { name: 'Switch off agent access' }));
    const dialog = await screen.findByRole('dialog', { name: 'Switch off agent access?' });
    expect(dialog.textContent).toContain('Every agent stops at once');
    await user.click(within(dialog).getByRole('button', { name: 'Switch off' }));
    expect(sent.find((entry) => entry.key === api.setAccess)?.body).toEqual({ enabled: false });
  });

  it('shows a member their own connections and nothing else, and lets them end one', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...mine([{ ...connection, mine: true }]),
      [api.endMine]: ok({
        ...connection,
        mine: true,
        revokedAt: stamp,
        revokeReason: 'by_member',
      }),
    });
    openConsole('/northfield/integrations');

    const table = await screen.findByRole('table', { name: /Your agent connections/ });
    expect(table.textContent).toContain('Synthetic assistant');
    expect(table.textContent).toContain('List submissions');
    expect(screen.queryByRole('table', { name: /API clients/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'AI agents' })).toBeNull();

    await user.click(
      screen.getByRole('button', { name: /End your connection to Synthetic assistant/ }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'End this connection?' });
    await user.click(within(dialog).getByRole('button', { name: 'End connection' }));

    const keys = sent.map((entry) => entry.key);
    expect(keys).toContain(api.endMine);
    expect(keys).not.toContain(api.clients);
    expect(keys).not.toContain(api.access);
  });
});

describe('the page where a member approves an agent', () => {
  const asked = (change: Record<string, string> = {}) =>
    `/northfield/integrations/authorise?${new URLSearchParams({
      response_type: 'code',
      client_id: AGENT,
      redirect_uri: RETURN,
      code_challenge: CHALLENGE,
      code_challenge_method: 'S256',
      state: 'synthetic-state',
      ...change,
    }).toString()}`;

  const consent = {
    [api.consent]: ok({
      client: { id: AGENT, name: 'Synthetic assistant' },
      issuer: ENDPOINT,
      tools: [
        {
          name: LIST,
          title: 'List submissions',
          module: 'grants',
          carries: 'internal',
          does: 'reads',
          personal: false,
        },
        {
          name: READ,
          title: 'Read a submission',
          module: 'grants',
          carries: 'personal',
          does: 'reads',
          personal: true,
        },
        {
          name: PROPOSE,
          title: "Change an application's owner",
          module: 'grants',
          carries: 'internal',
          does: 'proposes',
          personal: false,
        },
      ],
    }),
  };

  it('names the agent, offers the tools without personal data first, and sends the browser back with the answer', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...consent,
      [api.authorise]: ok({ redirectTo: `${RETURN}?code=fcc_synthetic&state=synthetic-state` }),
    });
    openConsole(asked());

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Connect Synthetic assistant?' }),
    ).toBeTruthy();
    const list = screen.getByRole<HTMLInputElement>('checkbox', { name: /List submissions/ });
    const read = screen.getByRole<HTMLInputElement>('checkbox', { name: /Read a submission/ });
    expect(list.checked).toBe(true);
    expect(read.checked).toBe(false);
    // Asking for a change is never ticked for them, whatever it carries.
    const propose = screen.getByRole<HTMLInputElement>('checkbox', {
      name: /^Ask for a change: Change an application's owner/,
    });
    expect(propose.checked).toBe(false);
    expect(screen.getByText('agent.example')).toBeTruthy();
    expect(screen.queryByText('This lets the agent see personal data')).toBeNull();

    await user.click(read);
    expect(screen.getByText('This lets the agent see personal data')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Connect Synthetic assistant' }));

    await vi.waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(`${RETURN}?code=fcc_synthetic&state=synthetic-state`);
    });
    expect(sent.find((entry) => entry.key === api.authorise)?.body).toEqual({
      clientId: AGENT,
      redirectUri: RETURN,
      codeChallenge: CHALLENGE,
      tools: [LIST, READ],
      personal: true,
      state: 'synthetic-state',
    });
  });

  it('ticks what the agent asked for, and tells the agent when the member says no', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...session(), ...consent });
    openConsole(asked({ scope: `${READ} personal` }));

    const read = await screen.findByRole<HTMLInputElement>('checkbox', {
      name: /Read a submission/,
    });
    expect(read.checked).toBe(true);
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: /List submissions/ }).checked,
    ).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Do not connect' }));
    const refusal = new URL(RETURN);
    refusal.searchParams.set('error', 'access_denied');
    refusal.searchParams.set('state', 'synthetic-state');
    refusal.searchParams.set('iss', ENDPOINT);
    expect(leaveFor).toHaveBeenLastCalledWith(refusal.href);
    expect(sent.map((entry) => entry.key)).not.toContain(api.authorise);
  });

  it('asks the server nothing, and sends the browser nowhere, for a request with parts missing', async () => {
    vi.mocked(leaveFor).mockClear();
    const changes: Record<string, string>[] = [
      { code_challenge_method: 'plain' },
      { response_type: 'token' },
      { client_id: 'not-an-id' },
      { code_challenge: 'short' },
    ];
    for (const change of changes) {
      const sent = stubApi({ ...session(), ...consent });
      const { unmount } = openConsole(asked(change));
      expect(await screen.findByText('This request is not complete')).toBeTruthy();
      expect(sent.map((entry) => entry.key)).not.toContain(api.consent);
      unmount();
    }
    expect(leaveFor).not.toHaveBeenCalled();
  });

  it("shows the server's refusal for an agent that is not registered, with no way on", async () => {
    stubApi({
      ...session(),
      [api.consent]: problem(409, 'This agent is not registered with your organisation.'),
    });
    openConsole(asked());

    expect(
      await screen.findByText('This agent is not registered with your organisation.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Connect/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Do not connect' })).toBeNull();
  });
});

describe("a webhook's delivery log", () => {
  const delivery = {
    id: DELIVERY,
    eventId: uuid(14),
    eventType: 'grants.decision_released.v1',
    sequence: 1,
    state: 'failed',
    code: 'http_error',
    nextAttemptAt: null,
    createdAt: stamp,
    attempts: [{ number: 1, at: stamp, httpStatus: 500, durationMs: 120, code: 'http_error' }],
  };
  const log = {
    [api.webhooks]: ok({ webhooks: [webhook] }),
    [api.deliveries]: ok({ deliveries: [delivery], nextCursor: null }),
  };

  it('says what became of each message, and sends one again', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      ...log,
      [api.resend]: ok({ ...delivery, state: 'pending', code: null }),
    });
    openConsole(`/northfield/integrations/webhooks/${WEBHOOK}/deliveries`);

    const table = await screen.findByRole('table', { name: /Deliveries/ });
    expect(table.textContent).toContain('Grants: decision released (version 1)');
    expect(table.textContent).toContain('Failed');
    expect(table.textContent).toContain('The receiver answered with an error');
    expect(table.textContent).toContain('status 500');
    expect(screen.getByText('Sent to https://hooks.example.org/fairfold')).toBeTruthy();

    await user.click(within(table).getByRole('button', { name: /^Send again/ }));
    expect(await screen.findByText('Queued to send again')).toBeTruthy();
    expect(sent.map((entry) => entry.key)).toContain(api.resend);
    expect(screen.getByRole('table', { name: /Deliveries/ }).textContent).toContain(
      'Waiting to send',
    );
  });
});
