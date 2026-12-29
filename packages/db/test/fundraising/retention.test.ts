// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Retention of Gift Aid records (migration 0447): app.apply_retention(
// 'gift_aid_records') empties the names and addresses on claim lines and
// declarations a day past keep_until, in the tenant set alone, deletes no row,
// and leaves a declaration that still covers what its donor gives next, and
// everything of a donor under a legal hold (ADR 0070). 'payment_payers'
// (migration 0505) empties who paid on payments that are not gifts.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { holdRow } from '../privacy/fixtures.ts';
import {
  addClaimedGift,
  declarationRow,
  giftRow,
  NAMED,
  paymentRow,
  paymentSourceRow,
} from './fixtures.ts';

interface Kept {
  readonly tenant: TestTenant;
  readonly donor: string;
  readonly member: string;
  readonly line: string;
  /** The declaration the claim used, which covers what the donor gives next. */
  readonly standing: string;
  /** One for the gift alone, and one that ended. */
  readonly single: string;
  readonly ended: string;
}

/** A sent claim and its declarations, each kept until so many days from now. */
async function addKept(days: number, tenant: TestTenant): Promise<Kept> {
  return asMigratorIn(tenant.id, async (client) => {
    const member = await addMember(client, tenant, ['programme_manager']);
    const { claim, line, gift, donor, declaration } = await addClaimedGift(client, tenant, member);
    const declare = (own: Row) =>
      insertRow(client, 'fundraising.declaration', declarationRow(tenant, member, donor, own));
    const single = await declare({ gift_id: gift, from_on: null });
    const ended = await declare({ ended_on: '2026-06-30' });
    await client.query(
      "UPDATE fundraising.claim SET status = 'sent', sent_on = '2026-07-01' WHERE id = $1",
      [claim],
    );
    for (const table of ['claim_line', 'declaration']) {
      await client.query(
        `UPDATE fundraising.${table}
            SET keep_until = (now() + pg_catalog.make_interval(days => $1))::date
          WHERE donor_party_id = $2`,
        [days, donor],
      );
    }
    return { tenant, donor, member, line, standing: declaration, single, ended };
  });
}

function apply(tenant: TestTenant) {
  return withClient('app_worker', async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
    const { rows } = await client.query<object>(
      "SELECT * FROM app.apply_retention('gift_aid_records')",
    );
    await client.query('COMMIT');
    return rows;
  });
}

const read = (tenant: TestTenant, table: string, id: string) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<Row>(
      `SELECT title, first_name, last_name, house, postcode, emptied_at IS NOT NULL AS emptied
         FROM fundraising.${table} WHERE id = $1`,
      [id],
    );
    return rows;
  });

const EMPTY = [
  { title: null, first_name: null, last_name: null, house: null, postcode: null, emptied: true },
];
const FULL = [{ ...NAMED, emptied: false }];

describe("app.apply_retention('gift_aid_records')", { timeout: 60_000 }, () => {
  let past: Kept;
  let kept: Kept;
  let other: Kept;

  beforeAll(async () => {
    const [tenant, elsewhere] = [await createTestTenant(), await createTestTenant()];
    past = await addKept(-2, tenant);
    kept = await addKept(0, tenant);
    other = await addKept(-2, elsewhere);
  }, 60_000);

  it('empties what is past its day and deletes nothing, once', async () => {
    const targets = (claimLines: number, declarations: number) => [
      { target: 'fundraising.claim_line', deleted: 0, anonymised: claimLines },
      { target: 'fundraising.declaration', deleted: 0, anonymised: declarations },
    ];
    expect(await apply(past.tenant)).toEqual(targets(1, 2));
    expect(await apply(past.tenant)).toEqual(targets(0, 0));

    expect(await read(past.tenant, 'claim_line', past.line)).toEqual(EMPTY);
    expect(await read(past.tenant, 'declaration', past.single)).toEqual(EMPTY);
    expect(await read(past.tenant, 'declaration', past.ended)).toEqual(EMPTY);
    // It still covers what they give next.
    expect(await read(past.tenant, 'declaration', past.standing)).toEqual(FULL);

    for (const { tenant, line, single } of [kept, other]) {
      expect(await read(tenant, 'claim_line', line)).toEqual(FULL);
      expect(await read(tenant, 'declaration', single)).toEqual(FULL);
    }
    const { rows } = await asMigratorIn(past.tenant.id, (client) =>
      client.query<{ changes: unknown }>(
        `SELECT changes FROM app.audit_event WHERE action = 'platform.retention.applied'
          ORDER BY changes ->> 'target'`,
      ),
    );
    expect(rows.map(({ changes }) => changes)).toEqual([
      { policy: 'gift_aid_records', target: 'fundraising.claim_line', anonymised: 1 },
      { policy: 'gift_aid_records', target: 'fundraising.declaration', anonymised: 2 },
    ]);
  });

  it('leaves a donor under a legal hold until somebody lifts it', async () => {
    const tenant = await createTestTenant();
    const { donor, member, line, single } = await addKept(-2, tenant);
    const hold = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'privacy.legal_hold', holdRow(tenant, donor, member)),
    );
    const emptied = async () => {
      const targets = (await apply(tenant)) as { anonymised: number }[];
      return targets.map(({ anonymised }) => anonymised);
    };
    expect(await emptied()).toEqual([0, 0]);
    expect(await read(tenant, 'claim_line', line)).toEqual(FULL);
    expect(await read(tenant, 'declaration', single)).toEqual(FULL);

    await asMigratorIn(tenant.id, (client) =>
      client.query('UPDATE privacy.legal_hold SET lifted_by = $1 WHERE id = $2', [member, hold]),
    );
    expect(await emptied()).toEqual([1, 2]);
  });

  it('holds even its owner to rows past their day', async () => {
    await withClient('migrator', async (client) => {
      await client.query('BEGIN');
      try {
        await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [
          kept.tenant.id,
        ]);
        await client.query('SET LOCAL ROLE owner_app_apply_retention');
        for (const [table, id] of [
          ['claim_line', kept.line],
          ['declaration', kept.single],
        ] as const) {
          const { rowCount } = await client.query(
            `UPDATE fundraising.${table} SET title = NULL WHERE id = $1`,
            [id],
          );
          expect(rowCount).toBe(0);
        }
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });
});

describe("app.apply_retention('payment_payers')", { timeout: 60_000 }, () => {
  const PAYER = {
    payer_name: 'Synthetic Donor',
    payer_email: 'donor@example.org',
    payer_ref: 'cus_synthetic',
    detail: 'For the synthetic hall',
  };
  const GONE = { payer_name: '', payer_email: '', payer_ref: null, detail: '' };

  it('forgets who paid 90 days after a payment was left out, and after a year in any case', async () => {
    const tenant = await createTestTenant();
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
    const ids = await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant, ['programme_manager']);
      const source = await insertRow(
        client,
        'fundraising.payment_source',
        paymentSourceRow(tenant, member),
      );
      await client.query('ALTER TABLE fundraising.payment DISABLE TRIGGER set_created_at');
      const add = (own: Row) =>
        insertRow(client, 'fundraising.payment', paymentRow(tenant, source, { ...PAYER, ...own }));
      const leftOut = (days: number) => ({ status: 'left_out', decided_at: ago(days) });
      const gift = await insertRow(client, 'fundraising.gift', giftRow(tenant, member, null));
      const added = {
        waiting: await add({ created_at: ago(364) }),
        oldWaiting: await add({ created_at: ago(366) }),
        leftOut: await add({ created_at: ago(100), ...leftOut(89) }),
        oldLeftOut: await add({ created_at: ago(100), ...leftOut(91) }),
        recorded: await add({
          created_at: ago(500),
          status: 'recorded',
          gift_id: gift,
          decided_at: ago(499),
          ...GONE,
          payer_ref: PAYER.payer_ref,
        }),
      };
      await client.query('ALTER TABLE fundraising.payment ENABLE TRIGGER set_created_at');
      return added;
    });
    const sweep = () =>
      withClient('app_worker', async (client) => {
        await client.query('BEGIN');
        await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
        const { rows } = await client.query<object>(
          "SELECT * FROM app.apply_retention('payment_payers')",
        );
        await client.query('COMMIT');
        return rows;
      });
    const target = 'fundraising.payment';
    expect(await sweep()).toEqual([{ target, deleted: 0, anonymised: 2 }]);
    expect(await sweep()).toEqual([{ target, deleted: 0, anonymised: 0 }]);

    const kept = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<Row & { id: string }>(
        'SELECT id, payer_name, payer_email, payer_ref, detail FROM fundraising.payment',
      );
      return new Map(rows.map(({ id, ...row }) => [id, row]));
    });
    expect(kept.get(ids.waiting)).toEqual(PAYER);
    expect(kept.get(ids.leftOut)).toEqual(PAYER);
    expect(kept.get(ids.oldWaiting)).toEqual(GONE);
    expect(kept.get(ids.oldLeftOut)).toEqual(GONE);
    // A later payment by the same person is still known by it.
    expect(kept.get(ids.recorded)).toEqual({ ...GONE, payer_ref: PAYER.payer_ref });
  });
});
