// SPDX-License-Identifier: AGPL-3.0-or-later

import { auditEventSchema } from '@pixel-scientists/domain/platform/audit-log';
import { describe, expect, it } from 'vitest';

import { readableChanges } from './changes.ts';

describe('readableChanges', () => {
  it('lists changed tokens by path, with a token that was not set as such', () => {
    const changes = readableChanges({
      'app.tenant_theme.tokens': {
        before: { 'dark.colorAccent': null, font: 'system' },
        after: { 'dark.colorAccent': '#112233', font: 'serif' },
      },
    });

    expect(changes).toEqual({
      'app.tenant_theme.tokens': {
        before: ['dark.colorAccent: not set', 'font: system'],
        after: ['dark.colorAccent: #112233', 'font: serif'],
      },
    });
  });

  it('leaves plain values, lists, the unusable marker and empty changes as stored', () => {
    const stored = {
      'app.tenant_theme.brand_colour': { before: '#111111', after: '#222222' },
      'app.tenant_theme.tokens': { before: 'unusable', after: null },
      'app.membership.roles': { after: ['a', 'b'] },
      'app.tenant_theme.logo': {},
    };

    expect(readableChanges(stored)).toEqual(stored);
  });

  it('gives an event the response schema accepts', () => {
    const event = {
      id: '0198b0e0-0000-7000-8000-000000000001',
      occurredAt: '2026-03-29T00:30:00.000Z',
      action: 'platform.theme.changed',
      entityType: 'platform.theme',
      entityId: '0198b0e0-0000-7000-8000-000000000002',
      actor: { kind: 'system' as const },
      changes: readableChanges({
        'app.tenant_theme.tokens': { before: { font: null }, after: { font: 'serif' } },
      }),
    };

    expect(auditEventSchema.safeParse(event).success).toBe(true);
  });
});
