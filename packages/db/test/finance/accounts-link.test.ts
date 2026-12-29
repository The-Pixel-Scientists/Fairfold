// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the accounts package (migrations 0424, 0460, 0501, 0502 and 0503): each table refuses
// another tenant's rows, a tenant has one open link, the web server never
// reads a sealed secret, and a record that was sent, or is in a file, keeps
// what was sent.

import { randomBytes, randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { asMember, attempt, committedAs, type Member } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import { addOrganisation } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addStaff } from './fixtures.ts';
import { fileLinkRow, fileRow, linkRow, recordRow } from './owed-fixtures.ts';

const staff = (...[client, tenant]: Parameters<RowFactory>): Promise<string> =>
  addMember(client, tenant, ['programme_manager']);

/** The tenant's one open link, made the first time it is asked for. */
const linked = async (...[client, tenant]: Parameters<RowFactory>) => {
  const { rows } = await client.query<{ id: string; created_by: string }>(
    'SELECT id, created_by FROM finance.accounts_link',
  );
  if (rows[0] !== undefined) return { member: rows[0].created_by, link: rows[0].id };
  const member = await staff(client, tenant);
  const link = await insertRow(client, 'finance.accounts_link', linkRow(tenant, member));
  return { member, link };
};

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'finance.accounts_link': async (client, tenant) => linkRow(tenant, await staff(client, tenant)),
  'finance.accounts_item': async (client, tenant) => ({
    tenant_id: tenant.id,
    link_id: (await linked(client, tenant)).link,
    kind: 'account',
    external_id: '300',
    name: 'Grants',
  }),
  'finance.accounts_mapping': async (client, tenant) => {
    const { member, link } = await linked(client, tenant);
    return {
      tenant_id: tenant.id,
      link_id: link,
      subject: 'owed_kind',
      subject_key: 'unspent',
      account_code: '300',
      updated_by: member,
    };
  },
  'finance.accounts_contact': async (client, tenant) => ({
    tenant_id: tenant.id,
    link_id: (await linked(client, tenant)).link,
    party_id: await addOrganisation(client, tenant),
    external_id: 'contact-1',
  }),
  'finance.accounts_record': async (client, tenant) => {
    const { member, link } = await linked(client, tenant);
    // Left out, so that it may also be put back.
    return recordRow(tenant, member, link, randomUUID(), {
      status: 'left_out',
      reason: 'Synthetic reason.',
      lines: '[]',
    });
  },
  'finance.accounts_file': async (client, tenant) => {
    const { member, link } = await linked(client, tenant);
    return fileRow(tenant, member, link);
  },
};

describe('accounts link cross-tenant denial', { timeout: 180_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('the rules of the link', { timeout: 60_000 }, () => {
  let tenant: TestTenant;
  let clerk: Member;
  let link: string;

  beforeAll(async () => {
    tenant = await createTestTenant();
    clerk = await addStaff(tenant);
    link = await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'finance.accounts_link',
        linkRow(tenant, clerk.id, {
          package: 'xero',
          account_name: 'SYNTHETICCLIENTID',
          sealed_secret: randomBytes(60),
          key_version: 1,
        }),
      ),
    );
  }, 60_000);

  type Client = Parameters<Parameters<typeof asMember>[2]>[0];
  const add = (client: Client, table: string, row: Row, keep = false): Promise<string> => {
    const { text, values } = insertStatement(client, table, row);
    return attempt(client, text, values, keep);
  };

  it('lets the web server keep a secret and never read one', async () => {
    await asMember(tenant.id, clerk, async (client) => {
      expect(await attempt(client, 'SELECT sealed_secret FROM finance.accounts_link')).toBe(
        '42501',
      );
      expect(
        await attempt(client, 'UPDATE finance.accounts_link SET sealed_secret = $1', [
          randomBytes(60),
        ]),
      ).toBe('ok');
    });
  });

  it('has one link open, which loses its secret when it ends and never opens again', async () => {
    await asMember(tenant.id, clerk, async (client) => {
      expect(await add(client, 'finance.accounts_link', linkRow(tenant, clerk.id))).toBe(
        '23505 accounts_link_open',
      );
      const end =
        "UPDATE finance.accounts_link SET status = 'ended', ended_at = now(), ended_by = $2";
      expect(await attempt(client, `${end} WHERE id = $1`, [link, clerk.id])).toBe(
        '23514 accounts_link_ended',
      );
      expect(
        await attempt(
          client,
          `${end}, sealed_secret = NULL, key_version = NULL WHERE id = $1`,
          [link, clerk.id],
          true,
        ),
      ).toBe('ok');
      expect(
        await attempt(client, "UPDATE finance.accounts_link SET status = 'new' WHERE id = $1", [
          link,
        ]),
      ).toBe('23514 accounts_link_ended_fixed');
      expect(await add(client, 'finance.accounts_link', linkRow(tenant, clerk.id))).toBe('ok');
    });
  });

  it('sends a record once, and the web server cannot say that one was sent', async () => {
    const source = randomUUID();
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'finance.accounts_record', recordRow(tenant, clerk.id, link, source)),
    );
    await asMember(tenant.id, clerk, async (client) => {
      expect(
        await add(client, 'finance.accounts_record', recordRow(tenant, clerk.id, link, source)),
      ).toBe('23505 accounts_record_once');
      expect(
        await attempt(
          client,
          "UPDATE finance.accounts_record SET external_id = 'x' WHERE id = $1",
          [id],
        ),
      ).toBe('42501');
      expect(await attempt(client, 'DELETE FROM finance.accounts_record WHERE id = $1', [id])).toBe(
        '23514 accounts_record_kept',
      );
      expect(
        await add(
          client,
          'finance.accounts_record',
          recordRow(tenant, clerk.id, link, randomUUID(), { status: 'left_out', lines: '[]' }),
        ),
      ).toBe('23514 accounts_record_sent');
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(
        await attempt(
          client,
          "UPDATE finance.accounts_record SET status = 'sent', external_id = 'x', sent_at = now() WHERE id = $1",
          [id],
          true,
        ),
      ).toBe('ok');
      expect(
        await attempt(
          client,
          "UPDATE finance.accounts_record SET status = 'waiting', external_id = NULL, sent_at = NULL WHERE id = $1",
          [id],
        ),
      ).toBe('23514 accounts_record_sent_fixed');
      expect(
        await attempt(client, 'UPDATE finance.accounts_record SET amount_minor = 1 WHERE id = $1', [
          id,
        ]),
      ).toBe('42501');
      expect(
        await attempt(
          client,
          "UPDATE finance.accounts_record SET ledger_status = 'paid', checked_at = now() WHERE id = $1",
          [id],
        ),
      ).toBe('ok');
    });
  });
});

describe('the rules of a sign-in', { timeout: 60_000 }, () => {
  it('is written by the web server, which never reads it, and replaced by the worker', async () => {
    const tenant = await createTestTenant();
    const clerk = await addStaff(tenant);
    await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'finance.accounts_link',
        linkRow(tenant, clerk.id, {
          package: 'quickbooks',
          account_name: 'SYNTHETICCLIENTID',
          sealed_secret: randomBytes(60),
          key_version: 1,
        }),
      ),
    );
    const set = (words: string) => `UPDATE finance.accounts_link SET ${words}`;
    const kept = 'sealed_sign_in = $1, sign_in_key_version = 1';
    const by = 'signed_in_at = now(), signed_in_by = $2';
    await committedAs(tenant.id, clerk, async (client) => {
      const sealed = randomBytes(60);
      expect(await attempt(client, set(kept), [sealed])).toBe('23514 accounts_link_sign_in');
      expect(await attempt(client, set(`${kept}, ${by}`), [sealed, clerk.id])).toBe(
        '23514 accounts_link_sign_in',
      );
      expect(
        await attempt(client, set(`${kept}, ${by}, company_id = '46'`), [sealed, clerk.id], true),
      ).toBe('ok');
      expect(await attempt(client, 'SELECT sealed_sign_in FROM finance.accounts_link')).toBe(
        '42501',
      );
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(await attempt(client, 'SELECT sealed_sign_in FROM finance.accounts_link')).toBe('ok');
      expect(await attempt(client, set(`${kept}, sign_in_until = now()`), [randomBytes(60)])).toBe(
        'ok',
      );
      expect(await attempt(client, set("company_id = '47'"))).toBe('42501');
    });
  });
});

describe('the rules of income', { timeout: 60_000 }, () => {
  it('goes under a name that is nobody’s, and can be marked put right where it changed here', async () => {
    const tenant = await createTestTenant();
    const clerk = await addStaff(tenant);
    const [link, party] = await asMigratorIn(tenant.id, async (client) => [
      await insertRow(
        client,
        'finance.accounts_link',
        linkRow(tenant, clerk.id, { sends: ['income'] }),
      ),
      await addOrganisation(client, tenant),
    ]);
    await asMigratorIn(tenant.id, async (client) => {
      const add = (change: Row) => {
        const row = recordRow(tenant, clerk.id, link, randomUUID(), change);
        const { text, values } = insertStatement(client, 'finance.accounts_record', row);
        return attempt(client, text, values, true);
      };
      const named = { payer_name: 'Donations' };
      expect(await add({ kind: 'income' })).toBe('23514 accounts_record_payer');
      expect(await add(named)).toBe('23514 accounts_record_payer');
      expect(await add({ ...named, kind: 'income', party_id: party })).toBe(
        '23514 accounts_record_payer',
      );
      const sent = { status: 'sent', sent_at: new Date(), external_id: 'x' };
      expect(await add({ ...named, ...sent, kind: 'income_back' })).toBe('ok');
      const right = (difference: string, to: string | null = null) =>
        attempt(
          client,
          'UPDATE finance.accounts_record SET put_right_at = now(), put_right_by = $1, put_right_for = $2, put_right_to = $3',
          [clerk.id, difference, to],
          true,
        );
      expect(await right('voided_there')).toBe('23514 accounts_record_put_right');
      expect(await right('changed_here')).toBe('23514 accounts_record_put_right_to');
      expect(await right('back_here', 'GBP')).toBe('23514 accounts_record_put_right_to');
      expect(await right('changed_here', '')).toBe('23514 accounts_record_put_right_to_length');
      expect(await right('back_here')).toBe('ok');
      expect(await right('changed_here', 'GBP 2026-06-01 []')).toBe('ok');
      expect(
        await attempt(client, "UPDATE finance.accounts_record SET payer_name = 'Another'"),
      ).toBe('23514 accounts_record_sent_fixed');
    });
  });

  it('gives a fund alone an account for income', async () => {
    const tenant = await createTestTenant();
    const clerk = await addStaff(tenant);
    await asMigratorIn(tenant.id, async (client) => {
      const link = await insertRow(client, 'finance.accounts_link', linkRow(tenant, clerk.id));
      const add = (subject: string) => {
        const { text, values } = insertStatement(client, 'finance.accounts_mapping', {
          tenant_id: tenant.id,
          link_id: link,
          subject,
          subject_key: randomUUID(),
          income_account_code: '200',
          updated_by: clerk.id,
        });
        return attempt(client, text, values);
      };
      expect(await add('programme')).toBe('23514 accounts_mapping_income_of');
      expect(await add('fund')).toBe('ok');
    });
  });
});

describe('the rules of a file', { timeout: 60_000 }, () => {
  let tenant: TestTenant;
  let clerk: Member;
  let link: string;
  let file: string;
  let record: string;

  beforeAll(async () => {
    tenant = await createTestTenant();
    clerk = await addStaff(tenant);
    await committedAs(tenant.id, clerk, async (client) => {
      link = await insertRow(client, 'finance.accounts_link', fileLinkRow(tenant, clerk.id));
      file = await insertRow(client, 'finance.accounts_file', fileRow(tenant, clerk.id, link));
      record = await insertRow(
        client,
        'finance.accounts_record',
        recordRow(tenant, clerk.id, link, randomUUID(), { file_id: file }),
      );
    });
  }, 60_000);

  const settle = (status: string) =>
    [
      'UPDATE finance.accounts_file SET status = $2, settled_at = now(), settled_by = $3 WHERE id = $1',
      [file, status, clerk.id],
    ] as const;

  it('has a layout when the package is a file, and never otherwise', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      for (const change of [{ file_layout: null }, { package: 'practice' }]) {
        const { text, values } = insertStatement(
          client,
          'finance.accounts_link',
          fileLinkRow(tenant, clerk.id, change),
        );
        expect(await attempt(client, text, values)).toBe('23514 accounts_link_file');
      }
    });
  });

  it('lets the web server mark its records sent, wait again and go, and change nothing in them', async () => {
    await asMember(tenant.id, clerk, async (client) => {
      const change = (set: string, keep = false) =>
        attempt(client, `UPDATE finance.accounts_record SET ${set} WHERE id = $1`, [record], keep);
      expect(await change('amount_minor = 1')).toBe('23514 accounts_record_file_fixed');
      expect(await change("status = 'failed', problem = 'other'")).toBe(
        '23514 accounts_record_in_file',
      );
      expect(await change("status = 'sent', sent_at = now()", true)).toBe('ok');
      expect(
        await attempt(client, 'DELETE FROM finance.accounts_record WHERE id = $1', [record]),
      ).toBe('23514 accounts_record_kept');
      expect(await change("sent_at = now() + interval '1 day'")).toBe(
        '23514 accounts_record_sent_fixed',
      );
      expect(await change("status = 'waiting', sent_at = NULL", true)).toBe('ok');
      expect(
        await attempt(client, 'DELETE FROM finance.accounts_record WHERE id = $1', [record]),
      ).toBe('ok');
    });
  });

  it('is taken back once and only while it is not imported, and keeps what it held', async () => {
    await asMember(tenant.id, clerk, async (client) => {
      expect(await attempt(client, ...settle('imported'), true)).toBe('ok');
      expect(await attempt(client, ...settle('taken_back'))).toBe('23514 accounts_file_order');
      expect(
        await attempt(
          client,
          "UPDATE finance.accounts_file SET status = 'made', settled_at = NULL, settled_by = NULL WHERE id = $1",
          [file],
          true,
        ),
      ).toBe('ok');
      expect(await attempt(client, ...settle('taken_back'), true)).toBe('ok');
      expect(await attempt(client, ...settle('imported'))).toBe('23514 accounts_file_order');
      expect(await attempt(client, 'UPDATE finance.accounts_file SET records = 2')).toBe('42501');
    });
    await asMigratorIn(tenant.id, async (client) => {
      expect(await attempt(client, 'UPDATE finance.accounts_file SET records = 2')).toBe(
        '23514 accounts_file_fixed',
      );
    });
  });

  it('holds a record of its own link alone', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      await client.query(
        "UPDATE finance.accounts_link SET status = 'ended', ended_at = now(), ended_by = $1",
        [clerk.id],
      );
      const other = await insertRow(client, 'finance.accounts_link', fileLinkRow(tenant, clerk.id));
      const { text, values } = insertStatement(
        client,
        'finance.accounts_record',
        recordRow(tenant, clerk.id, other, randomUUID(), { file_id: file }),
      );
      expect(await attempt(client, text, values)).toMatch(/^23503 /);
    });
  });
});
