// SPDX-License-Identifier: AGPL-3.0-or-later

import { clientPermissions, permissions, type Permission } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { clientChanges, clientInputSchema } from './clients.ts';
import {
  MAX_ATTEMPTS,
  RETRY_WAITS_SECONDS,
  isWebhookUrl,
  webhookInputSchema,
  webhookUpdateSchema,
} from './webhooks.ts';

const id = '00000000-0000-4000-8000-000000000001';

describe('an API client', () => {
  const valid = {
    name: 'Finance system',
    permissions: ['grants.applications.read'],
    ceiling: 'internal',
  };
  const accepts = (input: object) => clientInputSchema.safeParse(input).success;

  it('takes a name, permissions from the client list and a ceiling', () => {
    expect(accepts(valid)).toBe(true);
    expect(accepts({ ...valid, permissions: [...clientPermissions], ceiling: 'personal' })).toBe(
      true,
    );
    expect(clientInputSchema.parse({ ...valid, name: '  Finance system  ' }).name).toBe(
      'Finance system',
    );
  });

  it('refuses every permission the catalogue does not mark for clients', () => {
    const unmarked = (Object.keys(permissions) as Permission[]).filter(
      (permission) => !clientPermissions.includes(permission),
    );
    expect(unmarked).toContain('grants.decisions.record');
    expect(unmarked).toContain('connect.clients.manage');
    for (const permission of unmarked) {
      expect(accepts({ ...valid, permissions: [permission] }), permission).toBe(false);
    }
    expect(accepts({ ...valid, permissions: ['grants.everything.do'] })).toBe(false);
  });

  it('refuses no permissions, one listed twice, an unknown ceiling, special category data and unknown keys', () => {
    expect(accepts({ ...valid, permissions: [] })).toBe(false);
    expect(
      accepts({ ...valid, permissions: ['grants.applications.read', 'grants.applications.read'] }),
    ).toBe(false);
    expect(accepts({ ...valid, ceiling: 'special_category' })).toBe(false);
    expect(accepts({ ...valid, ceiling: 'public' })).toBe(false);
    expect(accepts({ ...valid, name: ' ' })).toBe(false);
    expect(accepts({ ...valid, name: 'a\nb' })).toBe(false);
    expect(accepts({ ...valid, secret: 'x' })).toBe(false);
  });

  it('names what changed, whatever the order of the permissions', () => {
    const before = {
      name: 'Finance system',
      permissions: ['party.records.read', 'grants.applications.read'] as Permission[],
      ceiling: 'internal' as const,
      requestsPerMinute: 120,
    };
    const same = { ...before, permissions: [...before.permissions].reverse() };
    expect(clientChanges(before, same)).toEqual([]);
    expect(
      clientChanges(before, {
        name: 'Ledger',
        permissions: ['party.records.read'],
        ceiling: 'personal',
        requestsPerMinute: 30,
      }),
    ).toEqual(['name', 'permissions', 'ceiling', 'requestsPerMinute']);
  });
});

describe('a webhook address', () => {
  it('is https with a host', () => {
    expect(isWebhookUrl('https://hooks.example.org/fairfold')).toBe(true);
    expect(isWebhookUrl('https://hooks.example.org:8443/a?b=c')).toBe(true);
  });

  it('is never plain http, another scheme, or one with a user name, password, fragment or space', () => {
    for (const url of [
      'http://hooks.example.org/',
      'ftp://hooks.example.org/',
      'https://user@hooks.example.org/',
      'https://user:pass@hooks.example.org/',
      'https://hooks.example.org/#part',
      'https://hooks.example.org/#',
      'https://hooks.example.org/a b',
      'https://hooks.example.org\\@evil.example/',
      'https://',
      'hooks.example.org',
      '',
      `https://hooks.example.org/${'a'.repeat(2000)}`,
    ]) {
      expect(isWebhookUrl(url), url).toBe(false);
    }
  });
});

describe('a webhook', () => {
  const valid = {
    clientId: id,
    url: 'https://hooks.example.org/fairfold',
    eventTypes: ['grants.application_submitted.v1'],
  };

  it('names its client, an address and events in the event name form', () => {
    expect(webhookInputSchema.safeParse(valid).success).toBe(true);
    for (const change of [
      { eventTypes: [] },
      { eventTypes: ['grants.application_submitted'] },
      { eventTypes: ['billing.invoice_paid.v1'] },
      { eventTypes: [valid.eventTypes[0], valid.eventTypes[0]] },
      { url: 'http://hooks.example.org/' },
      { clientId: 'client-1' },
      { secret: 'x' },
    ]) {
      expect(
        webhookInputSchema.safeParse({ ...valid, ...change }).success,
        JSON.stringify(change),
      ).toBe(false);
    }
  });

  it('keeps its client for life: a change names the address, the events and the pause alone', () => {
    const rest = { url: valid.url, eventTypes: valid.eventTypes };
    expect(webhookUpdateSchema.safeParse({ ...rest, paused: true }).success).toBe(true);
    expect(webhookUpdateSchema.safeParse({ ...valid, paused: true }).success).toBe(false);
  });

  it('is tried 8 times over about 45 hours', () => {
    expect(RETRY_WAITS_SECONDS).toHaveLength(MAX_ATTEMPTS - 1);
    const hours = RETRY_WAITS_SECONDS.reduce((sum, wait) => sum + wait, 0) / 3600;
    expect(hours).toBeGreaterThan(44);
    expect(hours).toBeLessThan(45);
  });
});
