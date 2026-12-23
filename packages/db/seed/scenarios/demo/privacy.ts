// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's data protection records (ADR 0051), kept by its data
// protection lead: a record of processing activities with the processors
// behind them, two impact assessments (one signed off, one in review), two
// open rights requests with their tasks and one a declined applicant sent
// from the portal with its messages, a legal hold, and a small breach that
// was assessed and did not need reporting. The processors are invented
// companies. Every time is counted from the day the seed runs.

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);
/** The declined applicant the demo signs people in as, so the request shows in their portal. */
const PORTAL_SENDER = ['Mark', 'Hedley'];

const dateFromNow = (days: number) => daysFromNow(days).toISOString().slice(0, 10);

/**
 * The demo funder's days off: the bank holidays in England and Wales from
 * 2026 to 2028, as its administrator would record them in settings.
 */
export const demoDaysOff: readonly string[] = [
  '2026-01-01',
  '2026-04-03',
  '2026-04-06',
  '2026-05-04',
  '2026-05-25',
  '2026-08-31',
  '2026-12-25',
  '2026-12-28',
  '2027-01-01',
  '2027-03-26',
  '2027-03-29',
  '2027-05-03',
  '2027-05-31',
  '2027-08-30',
  '2027-12-27',
  '2027-12-28',
  '2028-01-03',
  '2028-04-14',
  '2028-04-17',
  '2028-05-01',
  '2028-05-29',
  '2028-08-28',
  '2028-12-25',
  '2028-12-26',
];

/**
 * A request's statutory due date, as Data Protection's clock works it out:
 * the same date next month (or that month's last day), moved on past a
 * weekend or one of the funder's days off.
 */
export function dueOneMonthAfter(
  receivedOn: string,
  daysOff: ReadonlySet<string> = new Set(demoDaysOff),
): string {
  const [year, month, day] = receivedOn.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const due = new Date(Date.UTC(year, month, Math.min(day, lastDay)));
  const off = () => [0, 6].includes(due.getUTCDay()) || daysOff.has(due.toISOString().slice(0, 10));
  while (off()) due.setUTCDate(due.getUTCDate() + 1);
  return due.toISOString().slice(0, 10);
}

const processors = [
  ['Fellstone Hosting Ltd', 'Hosts Fairfold and its database in the UK', 'GB', -400, null],
  [
    'Quillmere Mail Services',
    'Sends the foundation’s emails and newsletter',
    'IE',
    -380,
    'adequacy_regulations',
  ],
  ['Tarnbeck Payroll', 'Runs payroll for the foundation’s staff', 'GB', -700, null],
] as const;

const activities = [
  {
    name: 'Grant applications and assessment',
    purpose:
      'Receiving, assessing and deciding on grant applications, and telling applicants the outcome.',
    legalBasis: 'legitimate_interests',
    data: ['identity', 'contact', 'financial'],
    subjects: ['applicants', 'trustees', 'contacts'],
    recipients: 'Assessors and panel members; partner funders where an applicant agrees.',
    retention: 'Seven years after the grant closes; unsuccessful applications for two years.',
    security: 'Role-based access, blind review for assessors, encryption in transit and at rest.',
    processors: [0, 1],
  },
  {
    name: 'Grant management and monitoring',
    purpose: 'Paying grants, monitoring visits, progress reports and evaluation.',
    legalBasis: 'contract',
    data: ['identity', 'contact', 'financial', 'location'],
    subjects: ['grant_holders', 'beneficiaries', 'contacts'],
    recipients: 'The foundation’s auditors.',
    retention: 'Seven years after the grant closes.',
    security: 'Role-based access; visit notes are kept to what the visit needs.',
    processors: [0],
  },
  {
    name: 'Due diligence and sanctions screening',
    purpose:
      'Checking that applicants are who they say they are and are not subject to financial sanctions.',
    legalBasis: 'legal_obligation',
    data: ['identity', 'criminal_offences'],
    subjects: ['applicants', 'trustees'],
    recipients: '',
    retention: 'Six years after the check.',
    security: 'Only due diligence officers see screening matches.',
    processors: [0],
  },
  {
    name: 'Equality monitoring',
    purpose:
      'Understanding who applies and who is funded, reported only in aggregate with small numbers hidden.',
    legalBasis: 'consent',
    special: 'explicit_consent',
    data: ['racial_or_ethnic_origin', 'health', 'religious_or_philosophical_beliefs'],
    subjects: ['applicants'],
    recipients: 'Nobody: published only as suppressed totals.',
    retention: 'Two years, then deleted.',
    security: 'Never shown to assessors or staff; aggregate reports apply a minimum group size.',
    processors: [0],
  },
  {
    name: 'Newsletter and events',
    purpose: 'Telling supporters and community groups about funds, workshops and events.',
    legalBasis: 'consent',
    data: ['identity', 'contact'],
    subjects: ['supporters', 'contacts'],
    recipients: '',
    retention: 'Until someone unsubscribes.',
    security: 'One-click unsubscribe; suppression list kept.',
    processors: [1],
  },
  {
    name: 'Staff and volunteers',
    purpose: 'Employing staff, paying them and supporting volunteers.',
    legalBasis: 'contract',
    special: 'employment_and_social_protection',
    data: ['identity', 'contact', 'financial', 'health'],
    subjects: ['staff', 'volunteers'],
    recipients: 'HMRC and the pension provider.',
    retention: 'Six years after someone leaves.',
    security: 'Held by the administrator only.',
    processors: [2],
  },
] as const;

export async function writePrivacy(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const lead = writer.member('data_protection_lead');
  const by = { created_by: lead, updated_by: lead };
  await client.query('UPDATE app.tenant SET days_off = $1::date[] WHERE id = $2', [
    demoDaysOff,
    tenantId,
  ]);

  const processorIds: string[] = [];
  for (const [name, service, country, signed, safeguard] of processors) {
    processorIds.push(
      await insert('privacy.processor', {
        tenant_id: tenantId,
        name,
        service,
        country_code: country,
        contract_signed_on: dateFromNow(signed),
        transfer_safeguard: safeguard,
        ...by,
      }),
    );
  }
  const activityIds: string[] = [];
  for (const activity of activities) {
    const id = await insert('privacy.processing_activity', {
      tenant_id: tenantId,
      name: activity.name,
      purpose: activity.purpose,
      legal_basis: activity.legalBasis,
      special_category_condition: 'special' in activity ? activity.special : null,
      data_categories: activity.data,
      subject_categories: activity.subjects,
      recipients: activity.recipients,
      retention: activity.retention,
      security_measures: activity.security,
      ...by,
    });
    activityIds.push(id);
    for (const index of activity.processors) {
      await insert('privacy.processing_activity_processor', {
        tenant_id: tenantId,
        processing_activity_id: id,
        processor_id: processorIds[index],
        created_by: lead,
      });
    }
  }

  const dpias = [
    {
      title: 'Sanctions screening of applicants and trustees',
      activities: [2],
      screening: { q_matching: 'yes', q_special: 'no', q_large: 'no', q_denial: 'yes' },
      risks: [
        {
          id: 'r_falsematch',
          description: 'Someone is wrongly treated as a sanctions match because of a similar name.',
          likelihood: 'possible',
          severity: 'significant',
          mitigation:
            'A person decides every possible match; nobody is refused on a match alone, and the reason is recorded.',
        },
      ],
      advice: 'Proportionate and necessary. Review yearly or when the screening list changes.',
      signedOff: true,
    },
    {
      title: 'Equality monitoring of applicants',
      activities: [3, 0],
      screening: {
        q_special: 'yes',
        q_vulnerable: 'unsure',
        q_scale: 'no',
        q_monitoring: 'no',
      },
      risks: [
        {
          id: 'r_reidentify',
          description: 'A small group in a published report could identify one applicant.',
          likelihood: 'possible',
          severity: 'severe',
          mitigation: 'Suppress any cell under ten and any round under twenty responses.',
        },
        {
          id: 'r_seenbystaff',
          description: 'Staff or assessors see an applicant’s answers and are influenced by them.',
          likelihood: 'remote',
          severity: 'significant',
          mitigation: 'Answers are aggregate only and never shown on an application.',
        },
      ],
      advice: '',
      signedOff: false,
    },
  ] as const;
  for (const dpia of dpias) {
    const id = await insert('privacy.dpia', {
      tenant_id: tenantId,
      title: dpia.title,
      status: 'in_review',
      screening: JSON.stringify(dpia.screening),
      risks: JSON.stringify(dpia.risks),
      dpo_advice: dpia.advice,
      ...by,
    });
    for (const index of dpia.activities) {
      await insert('privacy.dpia_processing_activity', {
        tenant_id: tenantId,
        dpia_id: id,
        processing_activity_id: activityIds[index],
        created_by: lead,
      });
    }
    // Signed off two months ago, for review a year after that. The database
    // stamps a sign-off with the time it happens, so its check is held off
    // while the seed writes the earlier time.
    if (dpia.signedOff) {
      await backdated(client, [['privacy.dpia', 'check_dpia']], async () => {
        await client.query(
          `UPDATE privacy.dpia
              SET status = 'signed_off', signed_off_by = $1, signed_off_at = $2, review_on = $3
            WHERE id = $4`,
          [lead, daysFromNow(-60), dateFromNow(305), id],
        );
      });
    }
  }

  // Two people asked about their own data: applicants, whose person rows
  // the grants seed wrote.
  const { rows: people } = await client.query<{ id: string; name: string }>(
    `SELECT id, given_name || ' ' || family_name AS name FROM party.person
      WHERE given_name || ' ' || family_name IN ('Gary Lumsden', 'Rosie Tait')`,
  );
  const person = (name: string) => {
    const found = people.find((row) => row.name === name)?.id;
    if (found === undefined) throw new Error(`The demo funder has no person ${name}.`);
    return found;
  };
  const requests = [
    {
      who: 'Gary Lumsden',
      kind: 'access',
      days: -12,
      channel: 'email',
      summary: 'Asked for a copy of everything held about him, including assessors’ comments.',
      identity: 'verified',
      tasks: [
        ['Export grants data, including review comments', 'grants', 3, true],
        ['Export contact history', 'crm', 5, false],
        ['Check the export for other people’s data before sending', 'privacy', 15, false],
      ],
    },
    {
      who: 'Rosie Tait',
      kind: 'rectification',
      days: -3,
      channel: 'email',
      summary: 'Her family name is spelt wrongly on an old newsletter record.',
      identity: 'requested',
      tasks: [['Correct the contact record and the newsletter list', 'crm', 7, false]],
    },
  ] as const;
  for (const request of requests) {
    const received = daysFromNow(request.days);
    const requestId = await insert('privacy.rights_request', {
      tenant_id: tenantId,
      kind: request.kind,
      subject_person_id: person(request.who),
      received_at: received,
      received_on: dateFromNow(request.days),
      channel: request.channel,
      summary: request.summary,
      identity_check: request.identity,
      due_on: dueOneMonthAfter(dateFromNow(request.days)),
      ...by,
    });
    for (const [title, module, due, done] of request.tasks) {
      await insert('privacy.request_task', {
        tenant_id: tenantId,
        request_id: requestId,
        title,
        assigned_to: lead,
        module_id: module,
        due_on: dateFromNow(request.days + due),
        completed_by: done ? lead : null,
        completed_at: done ? daysFromNow(request.days + due - 1) : null,
        ...by,
      });
    }
  }

  // An applicant who was turned down asked from the portal for what was
  // written about their application, answered the lead's question, and waits.
  const { rows: senders } = await client.query<{ person: string; membership: string }>(
    `SELECT pe.id AS person, m.id AS membership
       FROM party.person pe
       JOIN app.membership m ON m.tenant_id = pe.tenant_id AND m.user_id = pe.user_id
      WHERE pe.given_name = $1 AND pe.family_name = $2`,
    PORTAL_SENDER,
  );
  const [sender] = senders;
  if (sender === undefined) throw new Error('The demo funder has no declined applicant to ask.');
  const sentId = await insert('privacy.rights_request', {
    tenant_id: tenantId,
    kind: 'access',
    subject_person_id: sender.person,
    received_at: daysFromNow(-6),
    received_on: dateFromNow(-6),
    channel: 'portal',
    sent_by: sender.membership,
    summary:
      'Please send me what the assessors wrote about my last application, and anything else you hold about me.',
    identity_check: 'verified',
    due_on: dueOneMonthAfter(dateFromNow(-6)),
    created_by: sender.membership,
    updated_by: sender.membership,
  });
  await backdated(client, [['privacy.request_message', 'set_created_at']], async () => {
    for (const [side, days, body] of [
      [
        'staff',
        -5,
        'Thank you, we have started. Do you want the application from last year as well, or only the latest one?',
      ],
      ['person', -4, 'Only the latest one, please. A PDF by email would be fine.'],
    ] as const) {
      await insert('privacy.request_message', {
        tenant_id: tenantId,
        request_id: sentId,
        side,
        body,
        author_id: side === 'staff' ? lead : sender.membership,
        created_at: daysFromNow(days),
      });
    }
  });

  // One applicant disputes a repayment, so nothing about them may go yet.
  await insert('privacy.legal_hold', {
    tenant_id: tenantId,
    person_id: person('Rosie Tait'),
    reason: 'legal_claim',
    details: 'Disputes a repayment we asked for. Our solicitor needs every record kept as it is.',
    review_on: dateFromNow(45),
    ...by,
  });

  const breachId = await insert('privacy.breach', {
    tenant_id: tenantId,
    became_aware_at: daysFromNow(-19),
    discovered_at: daysFromNow(-19),
    description:
      'A panel briefing with three applicants’ contact details was emailed to a former panel member’s old address. The recipient replied the same afternoon to say they had deleted it unread.',
    data_categories: ['identity', 'contact'],
    approx_subjects: 3,
    approx_records: 3,
    consequences: 'Unlikely to cause harm: contact details only, deleted unread.',
    measures:
      'Panel distribution list updated; briefings now shared through the console instead of email.',
    recorded_by: lead,
    updated_by: lead,
  });
  // Assessed the next morning, well inside the 72 hours.
  await backdated(client, [['privacy.breach_assessment', 'set_created_at']], async () => {
    await insert('privacy.breach_assessment', {
      tenant_id: tenantId,
      breach_id: breachId,
      risk_level: 'unlikely',
      notify_ico: false,
      notify_subjects: false,
      rationale:
        'Contact details only, three people, a known recipient who confirmed deletion. Logged, not reported.',
      assessed_by: lead,
      created_at: daysFromNow(-18),
    });
  });
}
