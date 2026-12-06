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

const connectRoutes: RouteContract[] = Object.values(routes.connectRoutes);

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
    expect(new Set(exported)).toEqual(new Set(connectRoutes));
    for (const route of connectRoutes) expect(checkRoute(route), route.path).toEqual([]);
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
      ],
      'connect.clients.manage': [
        'POST /console/api-clients',
        'PUT /console/api-clients/:clientId',
        'POST /console/api-clients/:clientId/revoke',
        'POST /console/api-clients/:clientId/secrets',
        'DELETE /console/api-clients/:clientId/secrets/:secretId',
        'POST /console/webhooks',
        'PUT /console/webhooks/:webhookId',
        'DELETE /console/webhooks/:webhookId',
        'POST /console/webhooks/:webhookId/secret',
        'POST /console/webhooks/:webhookId/deliveries/:deliveryId/resend',
      ],
    });
  });

  it('need step-up for every change, and only administrators hold the permissions', () => {
    for (const route of connectRoutes) {
      if (route.method !== 'GET') expect(route, route.path).toMatchObject({ stepUp: true });
    }
    for (const [name, role] of Object.entries(roles)) {
      const held = (role.permissions as readonly string[]).filter((p) => p.startsWith('connect.'));
      expect(held, name).toEqual(
        name === 'tenant_admin' ? ['connect.clients.read', 'connect.clients.manage'] : [],
      );
    }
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
