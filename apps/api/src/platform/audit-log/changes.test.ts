// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AuditChanges } from '@pixel-scientists/db';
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

  it('names the columns of what the database’s own functions write', () => {
    const stored = (changes: object) => readableChanges(changes as AuditChanges);

    // party.erase_party
    expect(
      stored({ reason: 'subject_request', counts: { 'party.party': 1, 'party.organisation': 0 } }),
    ).toEqual({
      'app.job_request.reason': { after: 'subject_request' },
      'party.party.id': { after: 1 },
      'party.organisation.id': { after: 0 },
    });
    // the retention runs
    expect(stored({ policy: 'form_drafts', target: 'forms.response', deleted: 12 })).toEqual({
      'app.retention_policy.policy': { after: 'form_drafts' },
      'forms.response.id': { after: 12 },
    });
    expect(
      stored({ policy: 'gift_aid_records', target: 'fundraising.declaration', anonymised: 3 }),
    ).toEqual({
      'app.retention_policy.policy': { after: 'gift_aid_records' },
      'fundraising.declaration.id': { after: 3 },
    });
    expect(stored({ count: 40 })).toEqual({ 'app.audit_event.id': { after: 40 } });
    // app.restore_erasure_ledger_row
    expect(stored({ kind: 'party_erased', subjectKeyId: null })).toEqual({
      'app.erasure_ledger.kind': { after: 'party_erased' },
      'app.erasure_ledger.subject_key_id': { after: null },
    });
  });

  it('leaves out what the log cannot show, and never fails', () => {
    const odd = { 'not a field': { after: 1 }, 'app.file.id': { after: [{ a: 1 }] }, target: 3 };
    expect(readableChanges(odd as unknown as AuditChanges)).toEqual({ 'app.file.id': {} });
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
