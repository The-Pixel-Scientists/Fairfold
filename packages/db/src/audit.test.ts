// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from 'node:crypto';

import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type Transaction,
} from 'kysely';
import { permissions } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { insertAuditEvent, keptChanges } from './audit.ts';
import { offlineTransaction } from './offline.ts';

/** The whole message, so a refused key is never repeated in it. */
const REFUSED = /^Audit changes are keyed by a classified column id or a form field id\.$/;

describe('keptChanges', () => {
  it('keeps values of public and internal columns, and only the id of other fields', () => {
    expect(
      keptChanges({
        'app.tenant.name': { before: 'Old name', after: 'New name' },
        'app.membership.roles': { after: ['reviewer'] },
        'app.membership.user_id': { before: 'a-personal-value', after: 'another' },
        f_answer1: { after: 'an answer' },
      }),
    ).toEqual({
      'app.tenant.name': { before: 'Old name', after: 'New name' },
      'app.membership.roles': { after: ['reviewer'] },
      'app.membership.user_id': {},
      f_answer1: {},
    });
  });

  it.each([
    'someone@example.org',
    'jane.smith.gmail_com',
    'app.membership.not_a_column',
    'nowhere.table.column',
    'app.tenant.constructor',
    'app.__proto__.name',
    'app.membership',
    'App.Tenant.Name',
    '__proto__',
    '',
  ])('refuses %j, which is not a classified column or a form field id', (field) => {
    expect(() => keptChanges({ [field]: { after: 'x' } })).toThrow(REFUSED);
  });

  it('refuses the whole change set when one key is not classified', () => {
    expect(() =>
      keptChanges({
        'app.tenant.name': { after: 'New name' },
        'jane.smith.gmail_com': { after: 'x' },
      }),
    ).toThrow(REFUSED);
  });
});

describe('keptChanges, by column and value shape', () => {
  it.each([
    'app.config_version.diff',
    'app.tenant_theme.tokens',
    'app.tenant_theme.logo',
    'app.audit_event.changes',
  ])('records %s, a structured column, by its id alone', (field) => {
    expect(keptChanges({ [field]: { before: 'a', after: 'b' } })).toEqual({ [field]: {} });
  });

  it("keeps a logo's SHA-256 digest, and nothing else for it", () => {
    const sha256 = 'ab'.repeat(32);
    const logo = (after: unknown) => keptChanges({ 'app.tenant_theme.logo': { after } });
    expect(logo(sha256)).toEqual({ 'app.tenant_theme.logo': { after: sha256 } });
    expect(logo(Buffer.from('png'))).toEqual({ 'app.tenant_theme.logo': {} });
    expect(logo('AB'.repeat(32))).toEqual({ 'app.tenant_theme.logo': {} });
    expect(logo('iVBORw0KGgo=')).toEqual({ 'app.tenant_theme.logo': {} });
  });

  it('keeps changed tokens by path, or the marker for unusable ones', () => {
    const changes = {
      'app.tenant_theme.tokens': { before: { font: null }, after: { font: 'system' } },
    };
    expect(keptChanges(changes)).toEqual(changes);
    const cleared = { 'app.tenant_theme.tokens': { before: 'unusable', after: null } };
    expect(keptChanges(cleared)).toEqual(cleared);
  });

  it('keeps a tenant’s own words and default stages as short lists, and nothing else', () => {
    const changes = {
      'app.tenant.wording': { before: [], after: ['role.reviewer: Assessor'] },
      'app.tenant.default_stages': { before: [], after: ['Sift', 'Panel'] },
    };
    expect(keptChanges(changes)).toEqual(changes);
    expect(
      keptChanges({
        'app.tenant.wording': { after: { 'role.reviewer': 'Assessor' } },
        'app.tenant.default_stages': { after: ['x'.repeat(61)] },
      }),
    ).toEqual({ 'app.tenant.wording': {}, 'app.tenant.default_stages': {} });
  });

  it('keeps a role’s whole permission list, however long, but only known permissions', () => {
    const all = Object.keys(permissions);
    expect(all.length).toBeGreaterThan(20);
    const changes = { 'app.tenant_role.permissions': { before: [], after: all } };
    expect(keptChanges(changes)).toEqual(changes);
    expect(
      keptChanges({
        'app.tenant_role.permissions': { before: [], after: ['jane.smith@example.org'] },
      }),
    ).toEqual({ 'app.tenant_role.permissions': {} });
  });

  it('keeps an application’s country changes past 20, each named with its list', () => {
    const codes = Array.from({ length: 60 }, (_, i) =>
      String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
    );
    const after = [...codes.map((c) => `work ${c}`), ...codes.map((c) => `benefit ${c}`)];
    const changes = { 'grants.application_country.country_code': { before: [], after } };
    expect(keptChanges(changes)).toEqual(changes);
    expect(
      keptChanges({
        'grants.application_country.country_code': { before: ['GB'], after: [] },
      }),
    ).toEqual({ 'grants.application_country.country_code': {} });
    expect(
      keptChanges({
        'grants.application_country.country_code': { before: [], after: [...after, 'work ZZ'] },
      }),
    ).toEqual({ 'grants.application_country.country_code': {} });
  });

  it('keeps the id of every record an agent’s call gave it, past 20, and nothing else (#1201)', () => {
    const field = 'connect.agent_call.record_ids';
    const ids = Array.from({ length: 50 }, () => randomUUID());
    expect(keptChanges({ [field]: { after: ids } })).toEqual({ [field]: { after: ids } });
    for (const after of [[...ids, randomUUID()], ['jane.smith@example.org']]) {
      expect(keptChanges({ [field]: { after } })).toEqual({ [field]: {} });
    }
  });

  it.each([
    ['an unknown token path', { 'jane.smith': 'x' }],
    ['a nested value', { font: { name: 'system' } }],
    ['a list', ['system']],
    ['another string', 'system'],
    ['an object with a prototype', Object.create({ font: 'system' }) as object],
  ])('records tokens by their id alone when the value is %s', (_, after) => {
    expect(keptChanges({ 'app.tenant_theme.tokens': { after } })).toEqual({
      'app.tenant_theme.tokens': {},
    });
  });

  it.each([
    ['an object', { name: 'x' }],
    ['a nested list', [['reviewer']]],
    ['a list of 21 items', Array.from({ length: 21 }, (_, i) => `r${String(i)}`)],
    ['a big integer', 1n],
    ['a function', () => 'x'],
  ])('records a public or internal field by its id alone when its value is %s', (_, value) => {
    expect(keptChanges({ 'app.tenant.status': { before: 'active', after: value } })).toEqual({
      'app.tenant.status': {},
    });
  });

  it('keeps strings, numbers, booleans, null and short lists of them', () => {
    const changes = {
      'app.tenant.name': { before: 'Old name', after: 'New name' },
      'app.tenant.fiscal_year_start_month': { before: 4, after: 1 },
      'app.tenant_module.enabled': { before: false, after: true },
      'app.invitation.accepted_membership_id': { before: null },
      'app.membership.roles': { after: Array.from({ length: 20 }, () => 'reviewer') },
    };
    expect(keptChanges(changes)).toEqual(changes);
  });
});

describe('insertAuditEvent', () => {
  it('refuses changes over 65,536 bytes before it sends anything', async () => {
    const trx = await offlineTransaction();
    const name = 'n'.repeat(65_536);
    await expect(
      insertAuditEvent(trx, {
        requestId: 'r',
        actorKind: 'system',
        actorId: null,
        action: 'platform.tenant.updated',
        entityType: 'platform.tenant',
        entityId: 'e',
        changes: { 'app.tenant.name': { after: name } },
      }),
    ).rejects.toThrow(/^Audit changes are larger than 65,536 bytes\.$/);
  });

  it('writes the subject party id, or null when there is none', async () => {
    const sent: CompiledQuery[] = [];
    const db = new Kysely<unknown>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (kysely) => new PostgresIntrospector(kysely),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
      log: (event) => {
        sent.push(event.query);
      },
    });
    const subjectPartyId = '7d3c2b1a-0f9e-4d8c-b7a6-5e4d3c2b1a09';
    const row = {
      requestId: 'r',
      actorKind: 'system',
      actorId: null,
      action: 'party.person.updated',
      entityType: 'party.person',
      entityId: subjectPartyId,
      changes: {},
    } as const;
    const trx = db as unknown as Transaction<unknown>;
    await insertAuditEvent(trx, { ...row, subjectPartyId });
    await insertAuditEvent(trx, row);
    expect(
      sent.map(({ sql, parameters }) => [sql.includes('subject_party_id'), parameters.at(-1)]),
    ).toEqual([
      [true, subjectPartyId],
      [true, null],
    ]);
  });

  it("names the job columns for a job's event only, and only for a system event", async () => {
    const { db, sent } = recording();
    const trx = db as unknown as Transaction<unknown>;
    const job = { jobId: 'j', originMembershipId: 'm' };
    await insertAuditEvent(trx, { ...systemRow, job });
    await insertAuditEvent(trx, systemRow);
    expect(
      sent.map(({ sql, parameters }) => [sql.includes('job_id'), parameters.slice(-2)]),
    ).toEqual([
      [true, ['j', 'm']],
      [false, ['{}', null]],
    ]);
    await expect(
      insertAuditEvent(trx, { ...systemRow, actorKind: 'operator', job }),
    ).rejects.toThrow(/^Only a system event names a job\.$/);
    expect(sent).toHaveLength(2);
  });
});

const systemRow = {
  requestId: 'r',
  actorKind: 'system',
  actorId: null,
  action: 'platform.tenant.updated',
  entityType: 'platform.tenant',
  entityId: 't',
  changes: {},
} as const;

function recording(): { db: Kysely<unknown>; sent: CompiledQuery[] } {
  const sent: CompiledQuery[] = [];
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    log: (event) => {
      sent.push(event.query);
    },
  });
  return { db, sent };
}
