// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Organisation Profile's warehouse contribution (#364), against the test
// database: one tenant's documents, years, shares and requests and no
// other's, read alike by a report and by a feed, each document at its
// newest version, and never who is in a profile or what it says.

import { beforeAll, describe, expect, it } from 'vitest';

import {
  addCleanFile,
  addReceivedParts,
  addShareParts,
  bankRow,
  extraDetailRow,
  receivedPersonRow,
  shareDocumentRow,
  sharePersonRow,
  versionRow,
  yearRow,
  type ReceivedParts,
  type ShareParts,
} from '../../../../packages/db/test/passport/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { readAsFeed, readAsReport } from '../../../../packages/db/test/warehouse.ts';
import { passportWarehouse } from './warehouse.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly given: ShareParts;
  readonly held: ReceivedParts;
  readonly year: string;
}

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const given = await addShareParts(client, tenant);
    const { member, person, document, share } = given;
    await insertRow(
      client,
      'passport.document_version',
      versionRow(tenant, member, document, await addCleanFile(client, tenant, member), {
        number: 2,
        approved_on: '2026-03-01',
        expires_on: '2027-03-01',
      }),
    );
    const year = await insertRow(
      client,
      'passport.profile_year',
      yearRow(tenant, member, {
        ended_on: '2026-03-31',
        income_minor: '12500000',
        spending_minor: '11900000',
        reserves_minor: null,
      }),
    );
    await insertRow(client, 'passport.bank_evidence', bankRow(tenant, member));
    await insertRow(client, 'passport.extra_detail', extraDetailRow(tenant, member));
    await insertRow(client, 'passport.share_person', sharePersonRow(tenant, share, person));
    await insertRow(client, 'passport.share_document', shareDocumentRow(tenant, share, document));
    await insertRow(
      client,
      'passport.share_document',
      shareDocumentRow(tenant, share, document, {
        position: 1,
        document_id: null,
        not_held: true,
      }),
    );
    const held = await addReceivedParts(client, tenant);
    await insertRow(client, 'passport.received_person', receivedPersonRow(tenant, held.received));
    return { tenant, given, held, year };
  });
}

let a: Fixture;
let b: Fixture;

beforeAll(async () => {
  [a, b] = await Promise.all([addFixture(), addFixture()]);
}, 60_000);

describe('passportWarehouse', { timeout: 60_000 }, () => {
  it("reads the tenant's own documents, years, shares and requests", async () => {
    const rows = await readAsReport(passportWarehouse, a.tenant.id);
    expect(rows['passport_document']).toEqual([
      expect.objectContaining({
        id: a.given.document,
        versions: 2,
        approved_on: '2026-03-01',
        expires_on: '2027-03-01',
        archived_at: null,
      }),
    ]);
    expect(rows['passport_year']).toEqual([
      expect.objectContaining({
        id: a.year,
        ended_on: '2026-03-31',
        income_minor: 12_500_000,
        spending_minor: 11_900_000,
        reserves_minor: null,
      }),
    ]);
    // Two documents were asked for, and one went.
    expect(rows['passport_share']).toEqual([
      expect.objectContaining({
        id: a.given.share,
        funder: 'Synthetic funder',
        purpose: 'Synthetic fund',
        status: 'waiting',
        closes_on: '2099-01-01',
        decided_at: null,
        documents: 1,
      }),
    ]);
    expect(rows['passport_request']).toEqual([
      expect.objectContaining({
        id: a.held.request,
        organisation_id: a.held.organisation,
        application_id: null,
      }),
    ]);

    const text = JSON.stringify(rows);
    for (const kept of [
      'Ada Example',
      'Treasurer',
      'Synthetic policy.pdf',
      'title',
      a.given.person,
    ]) {
      expect(text).not.toContain(kept);
    }
    for (const theirs of [b.given.document, b.given.share, b.held.request, b.year]) {
      expect(text).not.toContain(theirs);
    }
  });

  it('reads the same as app_warehouse, which a feed runs as', async () => {
    expect(await readAsFeed(passportWarehouse, a.tenant.id)).toEqual(
      await readAsReport(passportWarehouse, a.tenant.id),
    );
  });
});
