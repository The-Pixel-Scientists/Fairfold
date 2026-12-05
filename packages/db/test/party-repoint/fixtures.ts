// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the re-point tests (migrations 0116 and 0117): one row of
// every grants, forms and privacy party key in a tenant, each naming the
// party a merge would move it from, and a survivor of each kind. Rows are
// added as migrator, with the tenant set, and committed.

import type pg from 'pg';

import { addFormsParts, responseRow } from '../forms/fixtures.ts';
import { addReleased, emailRow } from '../grants/decision-fixtures.ts';
import { adjustmentRow } from '../grants-adjustments/fixtures.ts';
import { addThread, staffMessage } from '../notes/fixtures.ts';
import { addOrganisation, addPerson } from '../party/fixtures.ts';
import { requestRow } from '../privacy/fixtures.ts';
import { addReminderTemplates, draftReminder } from '../reminders/fixtures.ts';
import { asMigratorIn, insertRow, type Row, type TestTenant } from '../tenants.ts';

/** A row's party key: the column, and the party it names now. */
export interface PartyKey {
  readonly table: string;
  readonly column: string;
  readonly kind: 'person' | 'organisation';
  readonly id: string;
  readonly loser: string;
}

export interface RepointRows {
  readonly keys: readonly PartyKey[];
  readonly survivor: { readonly person: string; readonly organisation: string };
}

/** Every column app_api may re-point, as "<schema>.<table>.<column>". */
export const REPOINT_COLUMNS = [
  'grants.application.applicant_person_id',
  'grants.application.organisation_id',
  'grants.decision_email.recipient_person_id',
  'grants.adjustment.organisation_id',
  'grants.message_notification.recipient_person_id',
  'grants.reminder_email.recipient_person_id',
  'forms.response.respondent_person_id',
  'privacy.rights_request.subject_person_id',
] as const;

/** A row for each of REPOINT_COLUMNS in `tenant`, and a survivor of each kind. */
export function addRepointRows(tenant: TestTenant): Promise<RepointRows> {
  return asMigratorIn(tenant.id, async (client: pg.ClientBase) => {
    const released = await addReleased(client, tenant);
    const { person, organisation } = released.parts;
    const insert = (table: string, row: Row) => insertRow(client, table, row);
    const thread = await addThread(client, tenant);
    const message = await insert('app.message', staffMessage(tenant, thread, released.manager));
    const { draftTemplate } = await addReminderTemplates(client, tenant, released.programme);
    const forms = await addFormsParts(client, tenant);
    const key = (table: string, column: string, id: string, loser = person): PartyKey => ({
      table,
      column,
      kind: column === 'organisation_id' ? 'organisation' : 'person',
      id,
      loser,
    });
    return {
      keys: [
        key('grants.application', 'applicant_person_id', released.application),
        key('grants.application', 'organisation_id', released.application, organisation),
        key(
          'grants.decision_email',
          'recipient_person_id',
          await insert('grants.decision_email', emailRow(tenant, released)),
        ),
        key(
          'grants.adjustment',
          'organisation_id',
          await insert('grants.adjustment', adjustmentRow(tenant, released.parts)),
          organisation,
        ),
        key(
          'grants.message_notification',
          'recipient_person_id',
          await insert('grants.message_notification', {
            tenant_id: tenant.id,
            message_id: message,
            recipient_person_id: person,
            template_version_id: released.template,
          }),
        ),
        key(
          'grants.reminder_email',
          'recipient_person_id',
          await insert(
            'grants.reminder_email',
            draftReminder(tenant, { application: released.application, person, draftTemplate }),
          ),
        ),
        key(
          'forms.response',
          'respondent_person_id',
          await insert('forms.response', responseRow(tenant, forms)),
          forms.person,
        ),
        key(
          'privacy.rights_request',
          'subject_person_id',
          await insert('privacy.rights_request', requestRow(tenant, person, released.manager)),
        ),
      ],
      survivor: {
        person: await addPerson(client, tenant),
        organisation: await addOrganisation(client, tenant),
      },
    };
  });
}
