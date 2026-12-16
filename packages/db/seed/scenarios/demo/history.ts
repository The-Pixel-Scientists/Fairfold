// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's history beyond grants (ADR 0051), written after its
// grants rows and its tools' parts, in the same transaction:
//
//   crm: an application_submitted event for every application sent, a
//     decision_released event for every decision released, as grants
//     records them, and the calls, meetings, emails and notes the programme
//     manager logged with a few groups.
//   assure: monitoring visits by the due diligence officer, one to the group
//     whose award was released, with its first progress report overdue, and
//     two before a decision, one with a follow-up still open.
//
// Every time is counted from the day the seed runs, as in hollinsea.ts.

import type { PartWriter } from '../wave1/write.ts';

const DAY = 86_400_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);
const dateFromNow = (days: number) => daysFromNow(days).toISOString().slice(0, 10);
/** A day counted from seeding, at a time in office hours, so logged calls do not all share the seed's time of day. */
const officeHoursFromNow = (days: number, nth: number) => {
  const at = daysFromNow(days);
  at.setUTCHours(9 + ((nth * 3) % 7), (nth * 17) % 60, 0, 0);
  return at;
};

/** What the programme manager logged, by group: kind, days from seeding, summary. */
const logged: Readonly<Record<string, readonly (readonly [string, number, string])[]>> = {
  'Brantmoor Digital Den': [
    [
      'call',
      -70,
      'Jordan asked whether refurbished laptops count as equipment. Said yes, if the wiping is done to a standard.',
    ],
    [
      'meeting',
      -28,
      'Award start-up meeting at the Den. Agreed quarterly reports, first one due a fortnight ago.',
    ],
    [
      'email',
      -5,
      'Chased the first progress report. Jordan says photos of the lending sessions are on the way.',
    ],
  ],
  'Edderby Colliery Learning Partnership': [
    [
      'meeting',
      -58,
      'Visited with the college. Strong partnership; they want to scale to Kettlewick next year.',
    ],
    [
      'note',
      -30,
      'Panel recommended the full £12,000. Hold the release until the due diligence visit is written up.',
    ],
  ],
  'Low Fellgate Youth Project': [
    ['call', -54, 'Liam called to check the bus costs are eligible. They are.'],
  ],
  'Hollinsea Makerspace': [
    ['email', -16, 'Sent Hannah the Skills for Tomorrow guidance and the link to the online form.'],
    ['note', -9, 'Possible partner for the Young Makers Fund youth panel.'],
  ],
  'Kettlewick Library Friends': [
    [
      'call',
      -38,
      'Shona asked if volunteers from the sixth form need checks. Pointed her to the safeguarding guidance.',
    ],
  ],
};

interface Visit {
  readonly group: string;
  readonly days: number;
  readonly type: 'in_person' | 'video_call' | 'phone_call';
  readonly findings: string;
  /** Each with whether it is done and when it is due, in days from seeding, if it has a date. */
  readonly followUps: readonly (readonly [action: string, done: boolean, due: number | null])[];
}

const visits: readonly Visit[] = [
  {
    group: 'Brantmoor Digital Den',
    days: -21,
    type: 'in_person',
    findings:
      'Forty laptops refurbished and twenty-six lent so far. The waiting list has grown since the award. Wiping log seen and in order.',
    followUps: [
      ['Send the device wiping policy', true, -14],
      [
        'Send the first quarterly progress report, with numbers lent and lessons given (overdue)',
        false,
        -14,
      ],
      ['Agree a date for the end-of-year visit', false, null],
    ],
  },
  {
    group: 'Edderby Colliery Learning Partnership',
    days: -33,
    type: 'in_person',
    findings:
      'Met the trustees and the college lead. Accounts and safeguarding policy seen. Room bookings confirmed for the first term.',
    followUps: [
      ['Send the signed partnership agreement with the college', false, 7],
      ['Confirm the bank account is in the partnership’s name', true, -26],
    ],
  },
  {
    group: 'Coldwell Staithes Men in Sheds',
    days: -12,
    type: 'video_call',
    findings:
      'Walked through the workshop on video. Insurance covers the new machines once installed.',
    followUps: [['Send the updated risk assessment for the laser cutter', true, -5]],
  },
];

export async function writeHistory(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const officer = writer.member('due_diligence_officer');

  const { rows: applications } = await client.query<{
    id: string;
    organisation_id: string;
    applicant_person_id: string;
    name: string;
    submitted_at: Date;
    decision_id: string | null;
    released_at: Date | null;
  }>(
    `SELECT a.id, a.organisation_id, a.applicant_person_id, o.name, a.submitted_at, d.id AS decision_id, d.released_at
       FROM grants.application a
       JOIN party.organisation o ON o.id = a.organisation_id
       LEFT JOIN grants.decision d ON d.application_id = a.id
      WHERE a.status <> 'draft'`,
  );
  const groups = new Map<
    string,
    { organisation: string; application: string; applicant: string }
  >();
  for (const application of applications) {
    groups.set(application.name, {
      organisation: application.organisation_id,
      application: application.id,
      applicant: application.applicant_person_id,
    });
    await insert('crm.interaction', {
      tenant_id: tenantId,
      party_id: application.organisation_id,
      kind: 'application_submitted',
      occurred_at: application.submitted_at,
      source_module: 'grants',
      source_entity_type: 'grants.application',
      source_entity_id: application.id,
    });
    if (application.decision_id !== null && application.released_at !== null) {
      await insert('crm.interaction', {
        tenant_id: tenantId,
        party_id: application.organisation_id,
        kind: 'decision_released',
        occurred_at: application.released_at,
        source_module: 'grants',
        source_entity_type: 'grants.decision',
        source_entity_id: application.decision_id,
      });
    }
  }

  const group = (name: string) => {
    const found = groups.get(name);
    if (found === undefined) throw new Error(`The demo funder has no application from ${name}.`);
    return found;
  };
  let nth = 0;
  for (const [name, entries] of Object.entries(logged)) {
    for (const [kind, days, summary] of entries) {
      nth += 1;
      await insert('crm.interaction', {
        tenant_id: tenantId,
        party_id: group(name).organisation,
        kind,
        occurred_at: officeHoursFromNow(days, nth),
        source_module: 'crm',
        summary,
        recorded_by: manager,
      });
    }
  }

  for (const visit of visits) {
    const { organisation, application, applicant } = group(visit.group);
    const visitId = await insert('assure.monitoring_visit', {
      tenant_id: tenantId,
      organisation_id: organisation,
      application_id: application,
      visited_on: dateFromNow(visit.days),
      visit_type: visit.type,
      findings: visit.findings,
      follow_ups: JSON.stringify(
        visit.followUps.map(([action, done, due]) => ({
          action,
          dueOn: due === null ? null : dateFromNow(due),
          done,
        })),
      ),
      recorded_by: officer,
      updated_by: officer,
    });
    // The applicant met the officer, as the visit's attendee.
    await insert('assure.visit_attendee', {
      tenant_id: tenantId,
      visit_id: visitId,
      person_id: applicant,
    });
  }
}
