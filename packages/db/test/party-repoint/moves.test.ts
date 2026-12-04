// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a re-point may change (migrations 0116 and 0117, ADR 0025): as
// app_api, a party key moves on its own, whatever the row's state, and
// nothing else moves with it, so no status, outcome, answer or attempt
// changes (rule 9). Only erasure clears a recipient, a cleared one stays
// cleared, an anonymous response never gains a respondent, and an extension
// moves with its application in one statement.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { anonymousRow, addFormsParts, responseRow } from '../forms/fixtures.ts';
import { addApplication } from '../grants/application-fixtures.ts';
import { addReleased, addSubmission, emailRow } from '../grants/decision-fixtures.ts';
import { adjustmentRow, EXTENSION } from '../grants-adjustments/fixtures.ts';
import { addThread, staffMessage } from '../notes/fixtures.ts';
import { addOrganisation, addPerson } from '../party/fixtures.ts';
import { requestRow } from '../privacy/fixtures.ts';
import { addReminded, draftReminder } from '../reminders/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

let tenant: TestTenant;
let person: string;
let organisation: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  [person, organisation] = await asMigratorIn(tenant.id, async (client) => [
    await addPerson(client, tenant),
    await addOrganisation(client, tenant),
  ]);
}, 60_000);

/** Add rows as migrator, committed. */
const given = <T>(work: (client: pg.ClientBase) => Promise<T>) => asMigratorIn(tenant.id, work);

const asApi = <T>(work: (client: pg.Client) => Promise<T>) => asRoleIn('app_api', tenant.id, work);

/** The row's columns, read in the caller's transaction. */
async function read(client: pg.ClientBase, table: string, id: string, columns: string) {
  const { rows } = await client.query<Row>(`SELECT ${columns} FROM ${table} WHERE id = $1`, [id]);
  return rows[0];
}

describe('a re-point', { timeout: 60_000 }, () => {
  it("moves a withdrawn application's applicant and organisation, and nothing with them", async () => {
    const id = await given(async (client) => {
      const { application } = await addSubmission(client, tenant);
      await client.query("UPDATE grants.application SET status = 'withdrawn' WHERE id = $1", [
        application,
      ]);
      return application;
    });
    await asApi(async (client) => {
      const columns = 'status, withdrawn_at, updated_by';
      const before = await read(client, 'grants.application', id, columns);
      const move = (set: string, values: unknown[]) =>
        outcome(client, `UPDATE grants.application SET ${set} WHERE id = $1`, [id, ...values]);
      expect(await move('applicant_person_id = $2', [person])).toBe('ok');
      expect(await move('organisation_id = $2', [organisation])).toBe('ok');
      expect(await move('applicant_person_id = $2, updated_by = NULL', [person])).toBe('55000');
      expect(await move("status = 'submitted'", [])).toBe('55000');
      await client.query(
        'UPDATE grants.application SET applicant_person_id = $2, organisation_id = $3 WHERE id = $1',
        [id, person, organisation],
      );
      expect(await read(client, 'grants.application', id, columns)).toEqual(before);
    });
  });

  it("moves a sent decision email's recipient without counting an attempt", async () => {
    const email = await given(async (client) => {
      const id = await insertRow(
        client,
        'grants.decision_email',
        emailRow(tenant, await addReleased(client, tenant)),
      );
      await client.query("UPDATE grants.decision_email SET status = 'sent' WHERE id = $1", [id]);
      return id;
    });
    await asApi(async (client) => {
      const columns = 'status, attempts, last_attempt_at, sent_at';
      const before = await read(client, 'grants.decision_email', email, columns);
      const set = `UPDATE grants.decision_email SET recipient_person_id = $2`;
      expect(
        await outcome(client, `${set}, status = 'failed', error_code = 'timeout' WHERE id = $1`, [
          email,
          person,
        ]),
      ).toBe('55000');
      await client.query(`${set} WHERE id = $1`, [email, person]);
      expect(await read(client, 'grants.decision_email', email, columns)).toEqual(before);
    });
  });

  it("moves a revoked adjustment's organisation, and an extension with its application", async () => {
    const [revoked, extended] = await given(async (client) => {
      const { parts } = await addSubmission(client, tenant);
      const id = await insertRow(client, 'grants.adjustment', adjustmentRow(tenant, parts));
      await client.query(
        "UPDATE grants.adjustment SET revoked_by = $2, revoke_reason_code = 'other' WHERE id = $1",
        [id, parts.member],
      );
      const draft = await addApplication(client, tenant);
      await insertRow(
        client,
        'grants.adjustment',
        adjustmentRow(tenant, draft.parts, { ...EXTENSION, application_id: draft.id }),
      );
      return [id, draft.parts.organisation];
    });
    await asApi(async (client) => {
      const columns = 'revoked_by, revoked_at, revoke_reason_code';
      const before = await read(client, 'grants.adjustment', revoked, columns);
      const set = 'UPDATE grants.adjustment SET organisation_id = $2';
      expect(
        await outcome(client, `${set}, revoke_reason_code = 'granted_in_error' WHERE id = $1`, [
          revoked,
          organisation,
        ]),
      ).toBe('55000');
      await client.query(`${set} WHERE id = $1`, [revoked, organisation]);
      expect(await read(client, 'grants.adjustment', revoked, columns)).toEqual(before);

      const application =
        'UPDATE grants.application SET organisation_id = $1 WHERE organisation_id = $2';
      expect(await outcome(client, application, [organisation, extended])).toBe('23503');
      expect(
        await outcome(
          client,
          `WITH adjustments AS (
             UPDATE grants.adjustment SET organisation_id = $1 WHERE organisation_id = $2)
           ${application}`,
          [organisation, extended],
        ),
      ).toBe('ok');
    });
  });

  it("moves a sent reminder's recipient without counting an attempt, never clears it nor moves a cleared one", async () => {
    const [sent, cleared] = await given(async (client) => {
      const to = await addReminded(client, tenant);
      const attempted = { attempts: 1, last_attempt_at: new Date() };
      return [
        await insertRow(
          client,
          'grants.reminder_email',
          draftReminder(tenant, to, { ...attempted, status: 'sent', sent_at: new Date() }),
        ),
        await insertRow(
          client,
          'grants.reminder_email',
          draftReminder(tenant, to, {
            ...attempted,
            occurrence: 1,
            recipient_person_id: null,
            status: 'skipped',
            outcome_code: 'no_recipient',
          }),
        ),
      ];
    });
    await asApi(async (client) => {
      const columns = 'status, attempts, last_attempt_at, sent_at';
      const before = await read(client, 'grants.reminder_email', sent, columns);
      const set = 'UPDATE grants.reminder_email SET recipient_person_id = $2 WHERE id = $1';
      expect(await outcome(client, set, [cleared, person])).toBe('23514');
      expect(await outcome(client, set, [sent, null])).toBe('42501');
      await client.query(set, [sent, person]);
      expect(await read(client, 'grants.reminder_email', sent, columns)).toEqual(before);
    });
  });

  it("moves a notification's recipient, never clears it nor moves a cleared one", async () => {
    const [queued, sent, cleared] = await given(async (client) => {
      const released = await addReleased(client, tenant);
      const thread = await addThread(client, tenant);
      const row = {
        tenant_id: tenant.id,
        message_id: await insertRow(
          client,
          'app.message',
          staffMessage(tenant, thread, released.manager),
        ),
        recipient_person_id: released.parts.person,
        template_version_id: released.template,
      };
      return [
        await insertRow(client, 'grants.message_notification', row),
        await insertRow(client, 'grants.message_notification', {
          ...row,
          status: 'sent',
          sent_at: new Date(),
        }),
        await insertRow(client, 'grants.message_notification', {
          ...row,
          recipient_person_id: null,
          status: 'failed',
          error_code: 'no_address',
        }),
      ];
    });
    await asApi(async (client) => {
      const set = 'UPDATE grants.message_notification SET recipient_person_id = $2 WHERE id = $1';
      expect(await outcome(client, set, [queued, person])).toBe('ok');
      expect(await outcome(client, set, [cleared, person])).toBe('55000');
      expect(await outcome(client, set, [sent, null])).toBe('42501');
      expect(await outcome(client, set, [queued, null])).toBe('42501');
    });
  });

  it("moves a signed-in response's respondent alone, and never gives an anonymous one any", async () => {
    const [signedIn, anonymous] = await given(async (client) => {
      const parts = await addFormsParts(client, tenant);
      return [
        await insertRow(client, 'forms.response', responseRow(tenant, parts)),
        await insertRow(client, 'forms.response', anonymousRow(tenant, parts)),
      ];
    });
    await asApi(async (client) => {
      const columns = 'status, answers, submitted_at, retain_until';
      const before = await read(client, 'forms.response', signedIn, columns);
      const set = 'UPDATE forms.response SET respondent_person_id = $2';
      expect(
        await outcome(client, `${set}, answers = '{}' WHERE id = $1`, [signedIn, person]),
      ).toBe('55000');
      expect(await outcome(client, `${set} WHERE id = $1`, [anonymous, person])).toBe('55000');
      await client.query(`${set} WHERE id = $1`, [signedIn, person]);
      expect(await read(client, 'forms.response', signedIn, columns)).toEqual(before);
    });
  });

  it("moves a rights request's subject", async () => {
    const request = await given(async (client) =>
      insertRow(
        client,
        'privacy.rights_request',
        requestRow(tenant, await addPerson(client, tenant), await addMember(client, tenant)),
      ),
    );
    await asApi(async (client) => {
      await client.query('UPDATE privacy.rights_request SET subject_person_id = $2 WHERE id = $1', [
        request,
        person,
      ]);
      expect(await read(client, 'privacy.rights_request', request, 'subject_person_id')).toEqual({
        subject_person_id: person,
      });
    });
  });
});
