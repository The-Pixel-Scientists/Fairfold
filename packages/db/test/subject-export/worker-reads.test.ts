// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The subject access export's reads of crm and forms (migrations 0115 and 0301):
// app_worker holds exactly CRM_WORKER_RIGHTS and FORMS_WORKER_RIGHTS there,
// so it reads the columns `crmSubjectData` and `formsSubjectData` list and
// nothing more, writes nothing new, and with one tenant set reaches none of
// another tenant's rows. The cross-tenant tests of each crm and forms table
// run as every role with a grant, app_worker now included.

import { beforeAll, describe, expect, it } from 'vitest';

import { CRM_WORKER_RIGHTS } from '../catalogue/crm.ts';
import { FORMS_WORKER_RIGHTS } from '../catalogue/forms.ts';
import { withClient } from '../connect.ts';
import { addCrmParts, listRow, mergeRow, noteRow, referenceRow } from '../crm/fixtures.ts';
import { addFormsParts, responseRow } from '../forms/fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import { heldRights } from '../privilege-lint.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';

/** Each table the export reads, and the columns that hold the subject. */
const SUBJECT_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  'crm.list_member': ['party_id'],
  'crm.interaction': ['party_id'],
  'crm.merge_record': ['loser_id', 'survivor_id'],
  'crm.duplicate_dismissal': ['party_id', 'other_party_id'],
  'crm.external_reference': ['party_id'],
  'crm.relationship': ['from_party_id', 'to_party_id'],
  'forms.response': ['respondent_person_id'],
};

/** The columns app_worker may read in `table`, from the catalogue. */
const readable = (table: string) =>
  [...CRM_WORKER_RIGHTS, ...FORMS_WORKER_RIGHTS]
    .filter((right) => right.startsWith(`SELECT on column ${table}.`))
    .map((right) => right.slice(`SELECT on column ${table}.`.length));

interface Subjects {
  readonly person: string;
  readonly respondent: string;
}

/** One person's rows in every table the export reads, as migrator. */
async function addSubjects(tenant: TestTenant): Promise<Subjects> {
  return asMigratorIn(tenant.id, async (client) => {
    const { member, person, organisation } = await addCrmParts(client, tenant);
    const other = await addPerson(client, tenant);
    const list = await insertRow(client, 'crm.list', listRow(tenant, member));
    await insertRow(client, 'crm.list_member', {
      tenant_id: tenant.id,
      list_id: list,
      party_id: person,
      added_by: member,
    });
    await insertRow(client, 'crm.interaction', noteRow(tenant, person, member));
    await insertRow(client, 'crm.merge_record', mergeRow(tenant, other, person, member));
    const [low, high] = person < other ? [person, other] : [other, person];
    await insertRow(client, 'crm.duplicate_dismissal', {
      tenant_id: tenant.id,
      kind: 'person',
      party_id: low,
      other_party_id: high,
      reason: 'different_person',
      created_by: member,
      updated_by: member,
    });
    await insertRow(client, 'crm.external_reference', referenceRow(tenant, person, member));
    await insertRow(client, 'crm.relationship', {
      tenant_id: tenant.id,
      kind: 'trustee',
      from_party_id: person,
      from_kind: 'person',
      to_party_id: organisation,
      created_by: member,
      updated_by: member,
    });
    const forms = await addFormsParts(client, tenant);
    await insertRow(client, 'forms.response', responseRow(tenant, forms));
    return { person, respondent: forms.person };
  });
}

let tenant: TestTenant;
let mine: Subjects;
let theirs: Subjects;

beforeAll(async () => {
  tenant = await createTestTenant();
  mine = await addSubjects(tenant);
  theirs = await addSubjects(await createTestTenant());
}, 60_000);

describe("the subject access export's crm and forms reads", { timeout: 60_000 }, () => {
  it('are exactly the rights app_worker holds in crm and forms', () =>
    withClient('migrator', async (client) => {
      const held = await heldRights(client, ['app_worker']);
      const inSchema = (schema: string) =>
        held
          .filter((right) => right.schema === schema)
          .map(({ privilege, object }) => `${privilege} on ${object}`)
          .sort();
      expect(inSchema('crm')).toEqual([...CRM_WORKER_RIGHTS].sort());
      expect(inSchema('forms')).toEqual([...FORMS_WORKER_RIGHTS].sort());
    }));

  it("reach every listed column of one tenant's subject rows and none of another's", async () => {
    await asRoleIn('app_worker', tenant.id, async (client) => {
      for (const [table, subjects] of Object.entries(SUBJECT_COLUMNS)) {
        const party = (subject: Subjects) =>
          table === 'forms.response' ? subject.respondent : subject.person;
        const read = async (subject: Subjects) =>
          (
            await client.query(
              `SELECT ${readable(table).join(', ')} FROM ${table}
                WHERE ${subjects.map((column) => `${column} = $1`).join(' OR ')}`,
              [party(subject)],
            )
          ).rowCount;
        expect(await read(mine), table).toBe(1);
        expect(await read(theirs), table).toBe(0);
      }
      const { rowCount } = await client.query(
        `SELECT v.definition FROM forms.response r
           JOIN forms.form_version v ON v.id = r.form_version_id
          WHERE r.respondent_person_id = $1`,
        [mine.respondent],
      );
      expect(rowCount).toBe(1);
    });
  });

  it('leave out every other column, and give no write', async () => {
    await asRoleIn('app_worker', tenant.id, async (client) => {
      for (const statement of [
        'SELECT idempotency_key_hash FROM forms.response',
        'SELECT request_hash FROM forms.response',
        'SELECT proof_hash FROM forms.response',
        'SELECT status FROM forms.form_version',
        'SELECT description FROM forms.form',
        'SELECT created_at FROM forms.form_watcher',
        "UPDATE forms.form_watcher SET how_often = 'daily'",
        'UPDATE forms.response_note SET body = body',
        'SELECT token_hash FROM forms.respondent_token',
        'SELECT name FROM crm.list',
        'SELECT name FROM crm.segment',
        'SELECT id FROM crm.relationship_kind',
        'UPDATE crm.relationship SET ends_on = ends_on',
        'UPDATE crm.list_member SET party_id = party_id',
        'UPDATE crm.interaction SET summary = summary',
        'UPDATE crm.external_reference SET url = url',
        'DELETE FROM crm.external_reference',
        'UPDATE forms.response SET answers = answers',
        'UPDATE forms.form_version SET definition = definition',
      ]) {
        expect(await outcome(client, statement), statement).toBe('42501');
      }
    });
  });
});
