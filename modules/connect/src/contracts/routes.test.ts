// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  checkRoute,
  clientReach,
  toolReach,
  type RouteContract,
} from '@pixel-scientists/domain/api';
import { decides, permissions, roles } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import * as routes from './routes.ts';

const allRoutes: RouteContract[] = Object.values(routes.connectRoutes);
/** The routes an administrator uses: every one but the token route, which a client calls with no session. */
const connectRoutes = allRoutes.filter((route) => route !== routes.issueClientToken);

/** Every property name anywhere in a schema, on both sides. */
function keysIn(schema: z.ZodType): string[] {
  const keys: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node !== null && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'properties') keys.push(...Object.keys(value as object));
        walk(value);
      }
    }
  };
  for (const io of ['input', 'output'] as const) walk(z.toJSONSchema(schema, { io }));
  return keys;
}

describe('connect routes', () => {
  it('keep every route rule, and are all listed in connectRoutes', () => {
    const exported = Object.values(routes).filter(
      (value) => typeof value === 'object' && 'audience' in value,
    );
    expect(new Set(exported)).toEqual(new Set(allRoutes));
    for (const route of allRoutes) expect(checkRoute(route), route.path).toEqual([]);
  });

  it('have one route with no session: the token route, which takes the OAuth form and nothing else', () => {
    expect(allRoutes.filter((route) => route.audience !== 'console')).toEqual([
      routes.issueClientToken,
    ]);
    const token = routes.issueClientToken;
    expect(token).toMatchObject({
      audience: 'public',
      method: 'POST',
      path: '/public/oauth/token',
      clientToken: true,
    });
    expect(token).not.toHaveProperty('idempotent');
    const form = {
      grant_type: 'client_credentials',
      client_id: '3f2b8c1e-5a47-4d0b-9c36-7e1f0a2b4c5d',
      client_secret: 'fcs_synthetic',
    };
    expect(token.body.safeParse(form).success).toBe(true);
    for (const bad of [
      { ...form, grant_type: 'password' },
      { ...form, scope: 'everything' },
      { ...form, client_id: 'not-an-id' },
      { ...form, client_secret: '' },
      { grant_type: form.grant_type },
    ]) {
      expect(token.body.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    // An agent's two grants (ADR 0056): a code with its PKCE verifier, and a refresh token. Never a secret.
    const code = {
      grant_type: 'authorization_code',
      code: 'fcc_synthetic',
      code_verifier: 'v'.repeat(43),
      client_id: form.client_id,
      redirect_uri: 'https://agent.example/callback',
    };
    const refresh = {
      grant_type: 'refresh_token',
      refresh_token: 'fcr_synthetic',
      client_id: form.client_id,
    };
    for (const good of [
      code,
      { ...code, resource: 'https://console.example.org/api/mcp/northfield' },
      refresh,
    ]) {
      expect(token.body.safeParse(good).success, JSON.stringify(good)).toBe(true);
    }
    for (const bad of [
      { ...code, code_verifier: 'short' },
      { ...code, client_secret: 'fcs_synthetic' },
      { ...code, redirect_uri: undefined },
      { ...refresh, client_secret: 'fcs_synthetic' },
      { ...refresh, client_id: undefined },
      { ...form, code: 'fcc_synthetic' },
    ]) {
      expect(token.body.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    // The mark is refused anywhere it could open a session route to a request with no Origin.
    expect(checkRoute({ ...routes.listClients, clientToken: true } as RouteContract)).not.toEqual(
      [],
    );
    expect(checkRoute({ ...token, body: z.strictObject({ note: z.string() }) })).not.toEqual([]);
  });

  it('are console routes over the whole tenant, under connect permissions only', () => {
    for (const route of connectRoutes) {
      expect(route).toMatchObject({ audience: 'console', module: 'connect', scope: 'tenant' });
      expect(Object.keys(permissions)).toContain(route.permission);
      expect(route.permission).toMatch(/^connect\./);
    }
  });

  it('give each permission its routes', () => {
    const byPermission: Record<string, string[]> = {};
    for (const route of connectRoutes) {
      (byPermission[String(route.permission)] ??= []).push(`${route.method} ${route.path}`);
    }
    expect(byPermission).toEqual({
      'connect.clients.read': [
        'GET /console/api-clients',
        'GET /console/api-clients/:clientId',
        'GET /console/webhook-event-types',
        'GET /console/webhooks',
        'GET /console/webhooks/:webhookId',
        'GET /console/webhooks/:webhookId/deliveries',
        'GET /console/agent-access',
      ],
      'connect.clients.manage': [
        'POST /console/api-clients',
        'PUT /console/api-clients/:clientId',
        'POST /console/api-clients/:clientId/approval',
        'POST /console/api-clients/:clientId/revoke',
        'POST /console/api-clients/:clientId/secrets',
        'DELETE /console/api-clients/:clientId/secrets/:secretId',
        'POST /console/webhooks',
        'PUT /console/webhooks/:webhookId',
        'DELETE /console/webhooks/:webhookId',
        'POST /console/webhooks/:webhookId/secret',
        'POST /console/webhooks/:webhookId/deliveries/:deliveryId/resend',
        'PUT /console/agent-access',
        'PUT /console/agent-tools',
        'POST /console/agent-clients',
        'POST /console/agent-clients/:agentClientId/remove',
        'PUT /console/agent-clients/:agentClientId/limit',
        'POST /console/agent-connections/:connectionId/revoke',
        'PUT /console/agent-proposal-settings',
      ],
      'connect.proposals.decide': [
        'GET /console/agent-proposals/overview',
        'GET /console/agent-proposals',
        'GET /console/agent-proposals/:proposalId',
        'POST /console/agent-proposals/:proposalId/decision',
        'POST /console/agent-proposals/:proposalId/withdraw',
        'GET /console/agent-proposal-settings',
      ],
      'connect.agents.authorise': [
        'GET /console/my-agent-connections',
        'POST /console/my-agent-connections/:connectionId/revoke',
        'GET /console/my-agent-drafts',
        'POST /console/my-agent-drafts/:draftId/use',
        'POST /console/my-agent-drafts/:draftId/discard',
        'GET /console/agent-consent',
        'POST /console/agent-consent',
      ],
    });
  });

  it('need step-up for every change but settling your own connections and drafts, and deciding what an agent proposed, and only administrators set anything up', () => {
    // Ending what you allowed takes access away, and settling a draft does nothing beyond it, so neither asks for a fresh sign-in.
    // A change that asks for one is never proposed, so making one that was asks for no more than its own screen does.
    const own: readonly unknown[] = [
      routes.revokeMyAgentConnection,
      routes.markMyAgentDraftUsed,
      routes.discardMyAgentDraft,
      routes.decideProposal,
      routes.withdrawProposal,
    ];
    for (const route of connectRoutes) {
      if (route.method !== 'GET' && !own.includes(route)) {
        expect(route, route.path).toMatchObject({ stepUp: true });
      }
    }
    for (const route of own) expect(route).not.toHaveProperty('stepUp');
    const held: Record<string, string[]> = {};
    for (const [name, role] of Object.entries(roles)) {
      const own = (role.permissions as readonly string[]).filter((p) => p.startsWith('connect.'));
      if (own.length > 0) held[name] = own;
    }
    // Staff who read records may let an agent act for them. The default reviewer, data protection and applicant roles may not.
    expect(held).toEqual({
      tenant_admin: [
        'connect.clients.read',
        'connect.clients.manage',
        'connect.agents.authorise',
        'connect.proposals.decide',
      ],
      programme_manager: ['connect.agents.authorise', 'connect.proposals.decide'],
      due_diligence_officer: ['connect.agents.authorise', 'connect.proposals.decide'],
      analyst: ['connect.agents.authorise'],
    });
  });

  it('are reachable by no API client and no agent tool: nothing outside manages what leaves', () => {
    expect(decides('connect.clients.manage')).toBe(true);
    for (const route of connectRoutes) {
      expect(route, route.path).not.toHaveProperty('outside');
      expect(clientReach(route), route.path).toBeNull();
      expect(toolReach(route), route.path).toBeNull();
    }
  });

  it('make idempotent exactly the routes that create a record', () => {
    const idempotent = connectRoutes.filter((route) => 'idempotent' in route);
    expect(idempotent.map((route) => route.path)).toEqual([
      '/console/api-clients',
      '/console/webhooks',
      '/console/agent-clients',
    ]);
  });

  it('never take or answer a hash, a token or a sealed value, and answer a secret only where it is made', () => {
    const withSecret: string[] = [];
    for (const route of connectRoutes) {
      const schemas = [route.body, route.query, ...Object.values(route.responses)].filter(
        (schema): schema is z.ZodType => schema instanceof z.ZodType,
      );
      const keys = schemas.flatMap(keysIn);
      expect(keys.join(' '), route.path).not.toMatch(/hash|token|sealed|keyVersion|password/i);
      if (keys.includes('secret')) withSecret.push(`${route.method} ${route.path}`);
      if (route.body instanceof z.ZodType) {
        expect(keysIn(route.body), route.path).not.toContain('secret');
      }
    }
    expect(withSecret).toEqual([
      'POST /console/api-clients/:clientId/secrets',
      'POST /console/webhooks/:webhookId/secret',
    ]);
  });
});
