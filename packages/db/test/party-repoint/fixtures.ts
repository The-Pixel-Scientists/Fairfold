// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the re-point tests (migrations 0116, 0117 and 0125): one row
// of every grants, forms, privacy and assure party key a merge moves in a
// tenant, each naming the party a merge would move it from, and a survivor
// of each kind. Rows are added as migrator, with the tenant set, and
// committed.

import { randomBytes } from 'node:crypto';

import type pg from 'pg';

import { visitRow } from '../assure/fixtures.ts';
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
  'grants.application.host_organisation_id',
  'grants.fellowship.host_organisation_id',
  'grants.fellowship_person.person_id',
  'grants.decision_email.recipient_person_id',
  'grants.adjustment.organisation_id',
  'grants.message_notification.recipient_person_id',
  'grants.application_message.audience_person_id',
  'grants.message_address.person_id',
  'grants.message_email.person_id',
  'grants.message_email_party.person_id',
  'grants.agreement_signature.person_id',
  'grants.reminder_email.recipient_person_id',
  'forms.response.respondent_person_id',
  'privacy.rights_request.subject_person_id',
  'privacy.legal_hold.person_id',
  'assure.monitoring_visit.organisation_id',
  'assure.visit_attendee.person_id',
  'grants.application_partner.organisation_id',
  'grants.application_partner.person_id',
  'grants.round_invitation.organisation_id',
  'grants.document_link.organisation_id',
  'grants.historic_file.organisation_id',
  'grants.application_colleague.person_id',
] as const;

/**
 * Party keys of assure records that app_api sets once, from none, when a
 * member links an officer to a person; a merge never moves them (ADR 0025).
 */
export const SET_ONCE_COLUMNS = [
  'assure.lookup_officer.person_id',
  'assure.screening_match.subject_party_id',
] as const;

/** A partner on `application`, without its party keys. */
const partnerRow = (tenant: TestTenant, application: string, member: string): Row => ({
  tenant_id: tenant.id,
  application_id: application,
  role: 'delivery_partner',
  created_by: member,
  updated_by: member,
});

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
    const visit = await insert(
      'assure.monitoring_visit',
      visitRow(tenant, organisation, released.manager),
    );
    const key = (table: string, column: string, id: string, loser = person): PartyKey => ({
      table,
      column,
      kind: column.endsWith('organisation_id') ? 'organisation' : 'person',
      id,
      loser,
    });
    const fellowship = await insert('grants.fellowship', {
      tenant_id: tenant.id,
      application_id: released.application,
      host_organisation_id: organisation,
      starts_on: '2027-01-01',
      first_ends_on: '2028-01-01',
      ends_on: '2028-01-01',
      cohort: '2027',
      created_by: released.manager,
      updated_by: released.manager,
    });
    // The agreement the person signed (migration 0540).
    const agreement = await insert('grants.agreement', {
      tenant_id: tenant.id,
      application_id: released.application,
      terms: 'Synthetic terms.',
      created_by: released.manager,
      updated_by: released.manager,
    });
    await client.query(
      `UPDATE grants.agreement SET state = 'offered', offered_at = now(), offered_by = $2
        WHERE id = $1`,
      [agreement, released.manager],
    );
    // A conversation with the person alone, by email (migration 0491).
    const alone = await addThread(client, tenant);
    const conversation = await insert('grants.application_message', {
      tenant_id: tenant.id,
      application_id: released.application,
      thread_id: alone,
      audience_person_id: person,
    });
    return {
      keys: [
        key('grants.application', 'applicant_person_id', released.application),
        key('grants.application', 'organisation_id', released.application, organisation),
        // An individual's application the organisation hosts (#209).
        key(
          'grants.application',
          'host_organisation_id',
          await insert('grants.application', {
            tenant_id: tenant.id,
            round_id: released.parts.round,
            form_version_id: released.parts.formVersion,
            applicant_person_id: await addPerson(client, tenant),
            organisation_id: null,
            applicant_kind: 'individual',
            host_organisation_id: organisation,
            created_by: released.parts.member,
            updated_by: released.parts.member,
          }),
          organisation,
        ),
        key('grants.fellowship', 'host_organisation_id', fellowship, organisation),
        key(
          'grants.fellowship_person',
          'person_id',
          await insert('grants.fellowship_person', {
            tenant_id: tenant.id,
            fellowship_id: fellowship,
            person_id: person,
            role: 'mentor',
            starts_on: '2027-01-01',
            created_by: released.manager,
            updated_by: released.manager,
          }),
        ),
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
        key('grants.application_message', 'audience_person_id', conversation),
        key(
          'grants.message_address',
          'person_id',
          await insert('grants.message_address', {
            tenant_id: tenant.id,
            thread_id: alone,
            person_id: person,
            token: randomBytes(16)
              .toString('hex')
              .replace(/[0189]/g, 'z'),
          }),
        ),
        key(
          'grants.message_email',
          'person_id',
          await insert('grants.message_email', {
            tenant_id: tenant.id,
            thread_id: alone,
            person_id: person,
            from_address: 'sender@example.org',
            state: 'waiting',
            held_for: 'other_sender',
            body: 'Synthetic reply',
            received_at: new Date(),
          }),
        ),
        key(
          'grants.message_email_party',
          'person_id',
          await insert('grants.message_email_party', {
            tenant_id: tenant.id,
            email_id: await insert('grants.message_email', {
              tenant_id: tenant.id,
              thread_id: alone,
              person_id: await addPerson(client, tenant),
              from_address: 'else@example.org',
              state: 'waiting',
              held_for: 'other_sender',
              body: 'Synthetic reply',
              received_at: new Date(),
            }),
            person_id: person,
          }),
        ),
        key(
          'grants.agreement_signature',
          'person_id',
          await insert('grants.agreement_signature', {
            tenant_id: tenant.id,
            agreement_id: agreement,
            person_id: person,
            role: 'Trustee',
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
        key(
          'privacy.legal_hold',
          'person_id',
          await insert('privacy.legal_hold', {
            tenant_id: tenant.id,
            person_id: person,
            reason: 'legal_claim',
            review_on: '2027-06-30',
            created_by: released.manager,
            updated_by: released.manager,
          }),
        ),
        key('assure.monitoring_visit', 'organisation_id', visit, organisation),
        key(
          'assure.visit_attendee',
          'person_id',
          await insert('assure.visit_attendee', {
            tenant_id: tenant.id,
            visit_id: visit,
            person_id: person,
          }),
        ),
        key(
          'grants.application_partner',
          'organisation_id',
          await insert('grants.application_partner', {
            ...partnerRow(tenant, released.application, released.manager),
            organisation_id: organisation,
          }),
          organisation,
        ),
        key(
          'grants.application_partner',
          'person_id',
          await insert('grants.application_partner', {
            ...partnerRow(tenant, released.application, released.manager),
            person_id: person,
          }),
        ),
        key(
          'grants.round_invitation',
          'organisation_id',
          await insert('grants.round_invitation', {
            tenant_id: tenant.id,
            round_id: released.parts.round,
            organisation_id: organisation,
            invited_by: released.manager,
          }),
          organisation,
        ),
        key(
          'grants.document_link',
          'organisation_id',
          await insert('grants.document_link', {
            tenant_id: tenant.id,
            organisation_id: organisation,
            url: 'https://files.example.org/agreements/1',
            host: 'files.example.org',
            label: 'Signed agreement',
            created_by: released.manager,
          }),
          organisation,
        ),
        key(
          'grants.historic_file',
          'organisation_id',
          await insert('grants.historic_file', {
            tenant_id: tenant.id,
            import_id: await insert('grants.historic_import', {
              tenant_id: tenant.id,
              title: 'Earlier system',
              match_on: 'organisation',
              created_by: released.manager,
            }),
            row_number: 1,
            file_name: 'report.pdf',
            reference: 'ORG-1',
            organisation_id: organisation,
            state: 'waiting',
          }),
          organisation,
        ),
        key(
          'grants.application_colleague',
          'person_id',
          ...(await (async () => {
            const colleague = await addPerson(client, tenant);
            const id = await insert('grants.application_colleague', {
              tenant_id: tenant.id,
              application_id: released.application,
              email: 'colleague@example.org',
              invited_by: released.manager,
            });
            await client.query(
              'UPDATE grants.application_colleague SET person_id = $2 WHERE id = $1',
              [id, colleague],
            );
            return [id, colleague] as const;
          })()),
        ),
      ],
      survivor: {
        person: await addPerson(client, tenant),
        organisation: await addOrganisation(client, tenant),
      },
    };
  });
}
