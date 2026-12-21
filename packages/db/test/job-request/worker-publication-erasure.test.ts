// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0120, as app_worker with one tenant set: the publication job
// reads what grants' 360Giving build and committed figures read, the subject
// access export reads the request and task columns `privacySubjectData`
// lists, and erasure deletes monitoring answers by application, each for that
// tenant alone. The worker reads no monitoring answer, changes no response
// and gains no write. Its exact rights are in worker-grants.test.ts and
// test/catalogue/privacy.ts; each table's cross-tenant test runs as every role
// with a grant, app_worker included.

import { beforeAll, describe, expect, it } from 'vitest';

import { PRIVACY_RIGHTS } from '../catalogue/privacy.ts';
import { addReleased, publisherRow } from '../grants/decision-fixtures.ts';
import { responseRow } from '../grants-adjustments/fixtures.ts';
import { eventRow, requestRow, taskRow } from '../privacy/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';

interface Held {
  readonly tenant: TestTenant;
  readonly decision: string;
  readonly application: string;
  readonly person: string;
  readonly request: string;
  readonly response: string;
}

/** A released award with its publisher details, a request about its applicant, and their monitoring answers, as migrator. */
async function addHeld(): Promise<Held> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const released = await addReleased(client, tenant);
    const { person } = released.parts;
    await insertRow(client, 'grants.publisher_setting', publisherRow(tenant));
    const request = await insertRow(
      client,
      'privacy.rights_request',
      requestRow(tenant, person, released.manager),
    );
    await insertRow(
      client,
      'privacy.request_clock_event',
      eventRow(tenant, request, released.manager),
    );
    await insertRow(client, 'privacy.request_task', taskRow(tenant, request, released.manager));
    const response = await insertRow(
      client,
      'grants.monitoring_response',
      responseRow(tenant, released.parts, released.application),
    );
    return {
      tenant,
      decision: released.decision,
      application: released.application,
      person,
      request,
      response,
    };
  });
}

/** The columns app_worker may read in privacy's `table`, from the catalogue. */
const readable = (table: string) =>
  PRIVACY_RIGHTS.app_worker
    .filter((right) => right.startsWith(`SELECT on column privacy.${table}.`))
    .map((right) => right.slice(`SELECT on column privacy.${table}.`.length));

/** The released awards query of modules/grants/src/server/export/awards.ts, for one decision. */
const AWARD = `
  SELECT a.id, a.organisation_id, d.amount_minor, d.currency, d.released_at, d.updated_at,
         r.title, r.updated_at, p.title, p.summary, p.updated_at
    FROM grants.decision d
    JOIN grants.application a ON a.id = d.application_id
    JOIN grants.round r ON r.id = a.round_id
    JOIN grants.programme p ON p.id = r.programme_id
   WHERE d.outcome = 'accepted' AND d.released_at IS NOT NULL AND d.id = $1`;

let mine: Held;
let theirs: Held;

beforeAll(async () => {
  [mine, theirs] = await Promise.all([addHeld(), addHeld()]);
}, 60_000);

describe("app_worker's publication, subject access and erasure rights", { timeout: 60_000 }, () => {
  it("read one tenant's released awards, publisher and time zone, and none of another's", () =>
    asRoleIn('app_worker', mine.tenant.id, async (client) => {
      expect((await client.query(AWARD, [mine.decision])).rowCount).toBe(1);
      expect((await client.query(AWARD, [theirs.decision])).rowCount).toBe(0);
      const publishers = await client.query(
        `SELECT funder_identifier, funder_name, identifier_prefix, updated_at
           FROM grants.publisher_setting`,
      );
      expect(publishers.rowCount).toBe(1);
      expect((await client.query('SELECT timezone FROM app.tenant')).rowCount).toBe(1);
    }));

  it("read every column privacySubjectData lists of one tenant's requests, and none of another's", () =>
    asRoleIn('app_worker', mine.tenant.id, async (client) => {
      const requests = (person: string) =>
        client.query(
          `SELECT ${readable('rights_request').join(', ')} FROM privacy.rights_request
            WHERE subject_person_id = $1`,
          [person],
        );
      const children = (table: string, columns: readonly string[], request: string) =>
        client.query(`SELECT ${columns.join(', ')} FROM privacy.${table} WHERE request_id = $1`, [
          request,
        ]);
      expect((await requests(mine.person)).rowCount).toBe(1);
      expect((await requests(theirs.person)).rowCount).toBe(0);
      for (const request of [mine.request, theirs.request]) {
        const count = request === mine.request ? 1 : 0;
        expect((await children('request_clock_event', ['*'], request)).rowCount).toBe(count);
        expect((await children('request_task', readable('request_task'), request)).rowCount).toBe(
          count,
        );
      }
    }));

  it("delete one tenant's monitoring answers by application, and none of another's", () =>
    asRoleIn('app_worker', mine.tenant.id, async (client) => {
      const remove = 'DELETE FROM grants.monitoring_response WHERE application_id = $1';
      expect((await client.query(remove, [theirs.application])).rowCount).toBe(0);
      expect(
        (
          await client.query('DELETE FROM grants.monitoring_response WHERE id = $1', [
            theirs.response,
          ])
        ).rowCount,
      ).toBe(0);
      expect((await client.query(remove, [mine.application])).rowCount).toBe(1);
    }));

  it('read no monitoring answer, change no response, and gain no other write', () =>
    asRoleIn('app_worker', mine.tenant.id, async (client) => {
      for (const statement of [
        'SELECT answers FROM grants.monitoring_response',
        'SELECT round_id FROM grants.monitoring_response',
        'SELECT form_version_id FROM grants.monitoring_response',
        'SELECT consent_given_at FROM grants.monitoring_response',
        'SELECT privacy_notice_version FROM grants.monitoring_response',
        'SELECT created_at FROM grants.monitoring_response',
        'UPDATE grants.monitoring_response SET application_id = application_id',
        'INSERT INTO grants.monitoring_response (tenant_id) VALUES (NULL)',
        'SELECT id FROM grants.publisher_setting',
        'SELECT created_by FROM grants.publisher_setting',
        'UPDATE grants.publisher_setting SET funder_name = funder_name',
        'SELECT budget_minor FROM grants.round',
        'SELECT updated_by FROM grants.round',
        'SELECT description FROM grants.programme',
        'SELECT updated_by FROM grants.programme',
        // Its name it may read since 0388, for the operator's new first invitation.
        'SELECT status FROM app.tenant',
        'SELECT id FROM app.tenant',
        'UPDATE app.tenant SET timezone = timezone',
        'UPDATE privacy.rights_request SET summary = summary',
        'UPDATE privacy.request_task SET title = title',
        'SELECT description FROM privacy.breach',
      ]) {
        expect(await outcome(client, statement), statement).toBe('42501');
      }
    }));
});
