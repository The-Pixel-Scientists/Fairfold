// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0301: relationships with dates between a person or an
// organisation and an organisation. Each tenant sees only its own kinds and
// links; a shipped kind fits only the kind of party it is for; a funder's
// own kind fits the party it names and takes no new links once archived; a
// pair has one open link of a kind; dates run forwards; nothing is deleted.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addCrmParts, insertOutcome, type CrmParts } from './fixtures.ts';
import { addOrganisation } from '../party/fixtures.ts';

const kindRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  label: 'Synthetic volunteer',
  from_kind: 'person',
  created_by: member,
  updated_by: member,
  ...change,
});

const linkRow = (tenant: TestTenant, parts: CrmParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  kind: 'trustee',
  from_party_id: parts.person,
  from_kind: 'person',
  to_party_id: parts.organisation,
  created_by: parts.member,
  updated_by: parts.member,
  ...change,
});

let tenant: TestTenant;
let parts: CrmParts;
let other: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  [parts, other] = await asMigratorIn(tenant.id, async (client) => [
    await addCrmParts(client, tenant),
    await addOrganisation(client, tenant),
  ]);
}, 60_000);

describe('crm relationships', { timeout: 60_000 }, () => {
  it("keep each tenant's kinds and links from every other tenant", async () => {
    await expectCrossTenantDenial('crm.relationship_kind', async (client, owner) =>
      kindRow(owner, (await addCrmParts(client, owner)).member),
    );
    await expectCrossTenantDenial('crm.relationship', async (client, owner) =>
      linkRow(owner, await addCrmParts(client, owner)),
    );
  });

  it('fit a shipped kind only to the party it is for, and a link never to itself', async () => {
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'crm.relationship',
        linkRow(tenant, parts, { kind: 'partner' }),
      ),
    ).not.toBe('ok');
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'crm.relationship',
        linkRow(tenant, parts, {
          kind: 'partner',
          from_party_id: parts.organisation,
          from_kind: 'organisation',
        }),
      ),
    ).toBe('23514');
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'crm.relationship',
        linkRow(tenant, parts, {
          kind: 'partner',
          from_party_id: other,
          from_kind: 'organisation',
        }),
      ),
    ).toBe('ok');
    // The far end is always an organisation.
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'crm.relationship',
        linkRow(tenant, parts, {
          kind: 'network_member',
          from_party_id: other,
          from_kind: 'organisation',
          to_party_id: parts.person,
        }),
      ),
    ).not.toBe('ok');
  });

  it('keep one open link of a kind per pair, with dates that run forwards', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const row = linkRow(tenant, parts, { kind: 'ambassador' });
      const add = () => {
        const { text, values } = insertStatement(client, 'crm.relationship', row);
        return outcome(client, text, values);
      };
      const id = await insertRow(client, 'crm.relationship', row);
      expect(await add()).toBe('23505');
      const dates = 'UPDATE crm.relationship SET starts_on = $2, ends_on = $3 WHERE id = $1';
      expect(await outcome(client, dates, [id, '2025-05-01', '2025-04-01'])).toBe('23514');
      await client.query(dates, [id, '2024-01-01', '2025-04-01']);
      // Ended, it makes room for a new open link of the same kind.
      expect(await add()).toBe('ok');
      expect(
        await outcome(client, 'UPDATE crm.relationship SET kind = $2 WHERE id = $1', [
          id,
          'trustee',
        ]),
      ).toBe('42501');
      expect(await outcome(client, 'DELETE FROM crm.relationship WHERE id = $1', [id])).toBe(
        '42501',
      );
    });
  });

  it("fit a funder's own kind to the party it names, and take no new link once archived", async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const add = (table: string, row: Row) => {
        const { text, values } = insertStatement(client, table, row);
        return outcome(client, text, values);
      };
      const kind = await insertRow(
        client,
        'crm.relationship_kind',
        kindRow(tenant, parts.member, { label: 'Synthetic founder' }),
      );
      const named = (label: string) => kindRow(tenant, parts.member, { label });
      expect(await add('crm.relationship_kind', named('SYNTHETIC FOUNDER'))).toBe('23505');
      expect(
        await add('crm.relationship_kind', named(`Hidden${String.fromCharCode(0x200b)}name`)),
      ).toBe('23514');
      const custom = { kind: 'custom', custom_kind_id: kind };
      expect(await add('crm.relationship', linkRow(tenant, parts, { kind: 'custom' }))).toBe(
        '23514',
      );
      expect(
        await add(
          'crm.relationship',
          linkRow(tenant, parts, { ...custom, from_party_id: other, from_kind: 'organisation' }),
        ),
      ).toBe('23514');
      expect(await add('crm.relationship', linkRow(tenant, parts, custom))).toBe('ok');
      await client.query('UPDATE crm.relationship_kind SET archived_at = now() WHERE id = $1', [
        kind,
      ]);
      expect(
        await add(
          'crm.relationship',
          linkRow(tenant, parts, { ...custom, starts_on: '2020-01-01', ends_on: '2021-01-01' }),
        ),
      ).toBe('23514');
      expect(await outcome(client, 'DELETE FROM crm.relationship_kind WHERE id = $1', [kind])).toBe(
        '42501',
      );
    });
  });
});
