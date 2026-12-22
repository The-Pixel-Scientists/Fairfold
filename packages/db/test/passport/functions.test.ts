// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The four functions that cross from one workspace to another (migration
// 0554, ADR 0084), each called as the role the app calls it with. They act
// only for the tenant that is set and only while both workspaces have the
// tool on, and what each may reach is no more than the share in hand. The
// whole journey through the API is in
// apps/api/src/modules/passport-sharing.integration.test.ts.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  setTestTenant,
  type TestTenant,
} from '../tenants.ts';
import {
  addFunderParts,
  addShareParts,
  codeHash,
  requestRow,
  setPassport,
  shareDocumentRow,
  sharePersonRow,
  shareRow,
  type FunderParts,
  type ShareParts,
} from './fixtures.ts';

const DENIED = '42501';

interface Pair {
  readonly funder: TestTenant;
  readonly charity: TestTenant;
  readonly asked: FunderParts;
  readonly parts: ShareParts;
}

/** A funder with an opened request, and a charity whose approved share answers it. */
async function addPair(): Promise<Pair> {
  const [funder, charity] = [await createTestTenant(), await createTestTenant()];
  const asked = await asMigratorIn(funder.id, async (client) => {
    await setPassport(client, funder, true);
    const added = await addFunderParts(client, funder);
    await client.query('UPDATE passport.profile_request SET opened_at = now() WHERE id = $1', [
      added.request,
    ]);
    return added;
  });
  const parts = await asMigratorIn(charity.id, async (client) => {
    await setPassport(client, charity, true);
    const added = await addShareParts(client, charity, funder.id, { request_id: asked.request });
    await insertRow(
      client,
      'passport.share_person',
      sharePersonRow(charity, added.share, added.person),
    );
    await insertRow(
      client,
      'passport.share_document',
      shareDocumentRow(charity, added.share, added.document, {
        version_id: added.version,
        title: 'Synthetic policy',
      }),
    );
    await client.query(
      `UPDATE passport.share SET status = 'approved', shared_content = '{}', decided_by = updated_by
        WHERE id = $1`,
      [added.share],
    );
    return added;
  });
  return { funder, charity, asked, parts };
}

async function value(client: pg.ClientBase, call: string, argument: unknown): Promise<unknown> {
  const { rows } = await client.query<{ value: unknown }>(`SELECT ${call} AS value`, [argument]);
  return rows[0]?.value;
}

const DELIVER = 'passport.deliver_share($1)';
const COPY = 'passport.copy_shared_file($1)';
const AGAIN = 'passport.ask_again($1)';
const OPEN = 'SELECT * FROM passport.open_request($1)';

let pair: Pair;
let stranger: TestTenant;

beforeAll(async () => {
  pair = await addPair();
  stranger = await createTestTenant();
  await asMigratorIn(stranger.id, (client) => setPassport(client, stranger, true));
}, 60_000);

describe('the functions that cross', { timeout: 60_000 }, () => {
  it('are called by the role that needs each and nobody else', () =>
    withClient('migrator', async (client) => {
      const { rows } = await client.query<{ role: string; name: string }>(
        `SELECT r.rolname AS role, p.proname AS name
           FROM pg_catalog.pg_proc p, pg_catalog.pg_roles r
          WHERE p.pronamespace = 'passport'::regnamespace AND p.prosecdef
            AND r.rolname IN ('app_api', 'app_worker', 'app_queue', 'app_auth')
            AND pg_catalog.has_function_privilege(r.rolname, p.oid, 'EXECUTE')
          ORDER BY 2, 1`,
      );
      expect(rows).toEqual([
        { role: 'app_api', name: 'ask_again' },
        { role: 'app_worker', name: 'copy_shared_file' },
        { role: 'app_api', name: 'deliver_share' },
        { role: 'app_api', name: 'open_request' },
      ]);
    }));

  it('do nothing with no tenant set, or for a workspace that is not a side', async () => {
    const share = pair.parts.share;
    for (const id of ['', stranger.id, pair.funder.id]) {
      await asRoleIn('app_api', id, async (client) => {
        expect(await value(client, DELIVER, share)).toBe(false);
      });
    }
    for (const id of ['', stranger.id, pair.charity.id]) {
      await asRoleIn('app_api', id, async (client) => {
        expect(await value(client, AGAIN, pair.asked.request)).toBe(false);
      });
    }
  });

  it('open a request once, for another workspace, with the right code and before its day', async () => {
    const hash = codeHash();
    const add = (change: object) =>
      asMigratorIn(pair.funder.id, async (client) =>
        insertRow(
          client,
          'passport.profile_request',
          requestRow(pair.funder, pair.asked.member, pair.asked.organisation, change as never),
        ),
      );
    const request = await add({
      token_hash: hash,
      token_expires_at: new Date(Date.now() + 60_000),
    });
    const [late, past] = [codeHash(), codeHash()];
    await add({ token_hash: late, token_expires_at: new Date(Date.now() - 60_000) });
    await add({
      token_hash: past,
      token_expires_at: new Date(Date.now() + 60_000),
      closes_on: '2020-01-01',
    });
    const opened = (tenant: string, code: Buffer) =>
      asRoleIn('app_api', tenant, async (client) => {
        const first = await client.query<{ request_id: string }>(OPEN, [code]);
        const second = await client.query(OPEN, [code]);
        expect(second.rows).toEqual([]);
        return first.rows.map((row) => row.request_id);
      });
    expect(await opened(pair.charity.id, hash)).toEqual([request]);
    expect(await opened(pair.funder.id, hash)).toEqual([]);
    expect(await opened('', hash)).toEqual([]);
    expect(await opened(pair.charity.id, codeHash())).toEqual([]);
    expect(await opened(pair.charity.id, late)).toEqual([]);
    expect(await opened(pair.charity.id, past)).toEqual([]);
  });

  it('stop when either side switches the tool off, or the organisation has stopped the funder', async () => {
    const off = await addPair();
    const deliver = () =>
      asRoleIn('app_api', off.charity.id, (client) => value(client, DELIVER, off.parts.share));
    expect(await deliver()).toBe(true);
    for (const side of [off.funder, off.charity]) {
      await asMigratorIn(side.id, (client) => setPassport(client, side, false));
      expect(await deliver()).toBe(false);
      await asMigratorIn(side.id, (client) => setPassport(client, side, true));
    }
    await asMigratorIn(off.charity.id, (client) =>
      client.query(
        `UPDATE passport.funder_connection SET stopped_at = now(), stopped_by = $2 WHERE id = $1`,
        [off.parts.connection, off.parts.member],
      ),
    );
    expect(await deliver()).toBe(false);
  });

  it('put one copy in the funder’s workspace, which the caller cannot read', async () => {
    const { funder, charity, asked, parts } = pair;
    await withClient('app_api', async (client) => {
      await client.query('BEGIN');
      await setTestTenant(client, charity.id);
      expect(await value(client, DELIVER, parts.share)).toBe(true);
      expect(await value(client, DELIVER, parts.share)).toBe(false);
      const seen = await client.query('SELECT id FROM passport.received_profile');
      expect(seen.rows).toEqual([]);
      await client.query('COMMIT');
    });
    await asRoleIn('app_api', funder.id, async (client) => {
      const { rows } = await client.query(
        `SELECT r.status, p.request_id, n.name, d.title, d.file_id
           FROM passport.received_profile p
           JOIN passport.profile_request r ON r.id = p.request_id
           JOIN passport.received_person n ON n.received_id = p.id
           JOIN passport.received_document d ON d.received_id = p.id`,
      );
      expect(rows).toEqual([
        {
          status: 'received',
          request_id: asked.request,
          name: 'Ada Example',
          title: 'Synthetic policy',
          file_id: null,
        },
      ]);
    });

    // The file, as the worker, in the organisation's transaction.
    const document = await asRoleIn('app_worker', charity.id, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        'SELECT id FROM passport.share_document WHERE share_id = $1',
        [parts.share],
      );
      return rows[0]?.id;
    });
    await asRoleIn('app_worker', funder.id, async (client) => {
      expect(await value(client, COPY, document)).toBeNull();
    });
    const key = await withClient('app_worker', async (client) => {
      await client.query('BEGIN');
      await setTestTenant(client, charity.id);
      const made = await value(client, COPY, document);
      expect(made).toMatch(new RegExp(`^clean/${funder.id}/[0-9a-f-]{36}$`));
      expect(await value(client, COPY, document)).toBeNull();
      // The worker, still in the organisation's tenant, sees no row of the copy.
      const { rows } = await client.query('SELECT id FROM app.file WHERE storage_key = $1', [made]);
      expect(rows).toEqual([]);
      await client.query('COMMIT');
      return made;
    });
    const copy = await asMigratorIn(funder.id, (client) =>
      client.query(
        `SELECT f.scan_state, f.linked_at IS NOT NULL AS linked, f.job_output
           FROM app.file f JOIN passport.received_document d ON d.file_id = f.id
          WHERE f.storage_key = $1`,
        [key],
      ),
    );
    expect(copy.rows).toEqual([{ scan_state: 'clean', linked: true, job_output: false }]);
  });

  it('let a funder ask again of an organisation it knows, five at a time', async () => {
    const { funder, charity, asked, parts } = await addPair();
    await withClient('app_api', async (client) => {
      await client.query('BEGIN');
      await setTestTenant(client, charity.id);
      expect(await value(client, DELIVER, parts.share)).toBe(true);
      await client.query('COMMIT');
    });
    const follow = await asMigratorIn(funder.id, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        'SELECT id FROM passport.received_profile',
      );
      return insertRow(
        client,
        'passport.profile_request',
        requestRow(funder, asked.member, asked.organisation, { asked_from: rows[0]?.id }),
      );
    });
    const ask = () =>
      asRoleIn('app_api', funder.id, async (client) => {
        const first = await value(client, AGAIN, follow);
        // It is opened as it is asked, so it cannot be asked twice.
        expect(await value(client, AGAIN, follow)).toBe(false);
        return first;
      });
    expect(await ask()).toBe(true);
    await asMigratorIn(charity.id, async (client) => {
      for (let count = 0; count < 5; count += 1) {
        await insertRow(
          client,
          'passport.share',
          shareRow(charity, parts.connection, parts.member),
        );
      }
    });
    expect(await ask()).toBe(false);
  });

  it('are the only way across: the app role reads neither side of the other', async () => {
    await asRoleIn('app_api', pair.funder.id, async (client) => {
      const { rows } = await client.query('SELECT id FROM passport.share');
      expect(rows).toEqual([]);
      expect(await outcome(client, 'SET ROLE owner_passport_deliver_share')).toBe(DENIED);
    });
  });
});
