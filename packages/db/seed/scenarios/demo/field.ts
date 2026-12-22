// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's Field App (ADR 0080), written after its archive: a
// checklist for monitoring visits, who is going on the two that are booked,
// two years of visits to groups it has funded, and what came back from
// phones for them. Most went straight on the record. A few clashed with a
// colleague's change and were settled, and one waits for someone to choose.
// One phone was lost and stopped.
//
// Every date is counted from the day the seed runs, and every finding is
// invented. No photo is seeded, since the seed stores no file.

import { randomBytes, randomUUID } from 'node:crypto';

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const MINUTE = 60_000;
const at = (days: number, hour: number, minute = 0) => {
  const moment = new Date(Date.now() + days * DAY);
  moment.setUTCHours(hour, minute, 0, 0);
  return moment;
};
const dateFromNow = (days: number) => at(days, 12).toISOString().slice(0, 10);

const KIND = 'assure.visit';

const items = [
  ['running', 'Is the project running as the application said?', '', 'yes_no', true],
  ['safeguarding', 'Safeguarding policy on show or to hand', '', 'yes_no', true],
  ['records', 'Attendance records seen', 'A register or sign-in sheet is enough.', 'yes_no', false],
  ['numbers', 'People taking part today', 'A rough count.', 'short_text', false],
  ['nextReport', 'Next progress report expected', '', 'date', false],
  ['photo', 'Photo of the space', 'Ask before you photograph anyone.', 'file', false],
] as const;

/** What was found, for past visits, used in turn. */
const findings = [
  'Session in full swing. Two new volunteers since the last report. The kitchen refit is finished and in use.',
  'Quiet day, but the register shows steady numbers. The coordinator would like help with a second funder’s form.',
  'Equipment is all there and marked. One laptop is away for repair, and they have a loan machine meanwhile.',
  'Met three people who take part. All said they would not have come without the bus fares.',
  'The hall booking changed to Thursdays, and numbers dipped for a month. They have recovered since.',
  'Good records and clear budget headings. They are a little under on sessions and plan two extra in spring.',
  'The heating failed last week and is fixed. They moved to the library in the meantime and lost no sessions.',
  'New chair since the award. She has read the agreement and asked sensible questions about reporting.',
  'A lively group of about twenty. The tutor is leaving in the summer and they have started to look for another.',
  'Saw the new workshop benches. Risk assessments are on the wall and signed.',
] as const;

interface PastVisit {
  readonly days: number;
  readonly by: 'officer' | 'manager';
  /** Minutes from finishing on the phone to arriving, or null for a visit written up in the console. */
  readonly delay: number | null;
  readonly clash?: 'phone' | 'record' | 'rewritten';
}

/** Two years of them, busier since phones came in 11 months ago. */
const past: readonly PastVisit[] = [
  { days: -690, by: 'officer', delay: null },
  { days: -610, by: 'manager', delay: null },
  { days: -540, by: 'officer', delay: null },
  { days: -470, by: 'officer', delay: null },
  { days: -398, by: 'manager', delay: null },
  { days: -331, by: 'officer', delay: 4 },
  { days: -318, by: 'officer', delay: 55 },
  { days: -297, by: 'officer', delay: 130 },
  { days: -284, by: 'manager', delay: 6, clash: 'record' },
  { days: -262, by: 'officer', delay: 35 },
  { days: -249, by: 'officer', delay: 3 },
  { days: -230, by: 'manager', delay: 95 },
  { days: -221, by: 'officer', delay: 18 },
  { days: -204, by: 'officer', delay: 240 },
  { days: -190, by: 'officer', delay: 12 },
  { days: -183, by: 'manager', delay: 40, clash: 'phone' },
  { days: -168, by: 'officer', delay: 1_300 },
  { days: -155, by: 'officer', delay: 7 },
  { days: -141, by: 'manager', delay: 25 },
  { days: -127, by: 'officer', delay: 70 },
  { days: -112, by: 'officer', delay: 5 },
  { days: -99, by: 'officer', delay: 150 },
  { days: -91, by: 'manager', delay: 22 },
  { days: -78, by: 'officer', delay: 33, clash: 'rewritten' },
  { days: -64, by: 'officer', delay: 9 },
  { days: -57, by: 'manager', delay: 60 },
  { days: -44, by: 'officer', delay: 15 },
  { days: -37, by: 'officer', delay: 48 },
  { days: -26, by: 'manager', delay: 8 },
  { days: -18, by: 'officer', delay: 110 },
  { days: -9, by: 'officer', delay: 20 },
];

export async function writeField(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const staff = {
    officer: writer.member('due_diligence_officer'),
    manager: writer.member('programme_manager'),
  };
  const admin = writer.member('tenant_admin');
  const itemIds = new Map(items.map(([key]) => [key, randomUUID()]));

  const checklistId = await insert('assure.checklist', {
    tenant_id: tenantId,
    programme_id: null,
    name: 'Monitoring visit',
    created_by: staff.officer,
    updated_by: staff.officer,
  });
  const versionId = await insert('assure.checklist_version', {
    tenant_id: tenantId,
    checklist_id: checklistId,
    version: 1,
    name: 'Monitoring visit',
    description: 'What to look at on a visit to a project we fund.',
    items: JSON.stringify(
      items.map(([key, label, help, kind, required]) => ({
        id: itemIds.get(key),
        label,
        help,
        kind,
        required,
      })),
    ),
    published_by: staff.officer,
  });
  await client.query('UPDATE assure.checklist SET current_version = 1 WHERE id = $1', [
    checklistId,
  ]);

  // The visits booked: who is going, and the checklist to take.
  const { rows: booked } = await client.query<{ id: string }>(
    'SELECT id FROM assure.monitoring_visit WHERE planned ORDER BY visited_on',
  );
  await client.query('UPDATE assure.monitoring_visit SET checklist_version_id = $1 WHERE planned', [
    versionId,
  ]);
  for (const [nth, { id }] of booked.entries()) {
    for (const member of nth === 0 ? [staff.officer, staff.manager] : [staff.officer]) {
      await insert('assure.visit_member', {
        tenant_id: tenantId,
        visit_id: id,
        membership_id: member,
      });
    }
  }

  await client.query(
    `INSERT INTO field.setting (tenant_id, hold_days, lock_minutes, passcode_tries, updated_by)
     VALUES ($1, 7, 5, 8, $2)`,
    [tenantId, admin],
  );

  const { rows: funded } = await client.query<{ organisation: string; application: string }>(
    `SELECT DISTINCT ON (a.organisation_id) a.organisation_id AS organisation, a.id AS application
       FROM grants.application a
       JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
      WHERE d.outcome = 'accepted' AND d.released_at IS NOT NULL
        AND NOT EXISTS (SELECT FROM assure.monitoring_visit v
                         WHERE v.organisation_id = a.organisation_id)
      ORDER BY a.organisation_id
      LIMIT $1`,
    [past.length],
  );
  if (funded.length === 0) throw new Error('The demo funder has funded no group to visit.');

  await backdated(
    client,
    [
      ['assure.monitoring_visit', 'stamp_now'],
      ['field.device', 'set_created_at'],
      ['field.packet', 'set_created_at'],
      ['field.submission', 'set_created_at'],
    ],
    async () => {
      const device = (
        member: string,
        name: string,
        from: number,
        seen: number,
        stopped?: number,
      ): Promise<string> =>
        insert('field.device', {
          tenant_id: tenantId,
          membership_id: member,
          name,
          created_at: at(from, 9, 12),
          last_seen_at: at(seen, 16, 40),
          ...(stopped === undefined
            ? {}
            : { stopped_at: at(stopped, 8, 55), stopped_by: member }),
        });
      const lost = await device(staff.officer, 'Old work phone', -340, -201, -200);
      const phones = {
        officer: await device(staff.officer, 'Work phone', -200, -1),
        manager: await device(staff.manager, 'My phone', -300, -8),
      };

      /** A record taken out the afternoon before and sent back on the day. */
      const send = async (input: {
        visitId: string;
        organisation: string;
        days: number;
        by: 'officer' | 'manager';
        delay: number;
        values: Readonly<Record<string, unknown>>;
        base?: Readonly<Record<string, string>>;
      }) => {
        const deviceId = input.by === 'officer' && input.days < -200 ? lost : phones[input.by];
        const finished = at(input.days, 11 + (Math.abs(input.days) % 5), Math.abs(input.days) % 60);
        const arrived = new Date(finished.getTime() + input.delay * MINUTE);
        const packetId = await insert('field.packet', {
          tenant_id: tenantId,
          device_id: deviceId,
          membership_id: staff[input.by],
          record_kind: KIND,
          record_id: input.visitId,
          subject_party_id: input.organisation,
          base: JSON.stringify(input.base ?? {}),
          created_at: at(input.days - 1, 15, 20),
          expires_at: at(input.days + 6, 15, 20),
          closed_at: arrived,
        });
        await insert('field.submission', {
          tenant_id: tenantId,
          packet_id: packetId,
          device_id: deviceId,
          membership_id: staff[input.by],
          send_id: randomUUID(),
          record_kind: KIND,
          record_id: input.visitId,
          subject_party_id: input.organisation,
          captured_at: finished,
          created_at: arrived,
          ...input.values,
        });
      };

      for (const [nth, visit] of past.entries()) {
        const group = funded[nth % funded.length];
        if (group === undefined) continue;
        const visitId = await insert('assure.monitoring_visit', {
          tenant_id: tenantId,
          organisation_id: group.organisation,
          application_id: group.application,
          visited_on: dateFromNow(visit.days),
          visit_type: nth % 7 === 3 ? 'video_call' : 'in_person',
          planned: false,
          findings: findings[nth % findings.length],
          follow_ups: '[]',
          checklist_version_id: versionId,
          checklist_answers: JSON.stringify({
            [itemIds.get('running') ?? '']: { kind: 'yes_no', value: 'yes' },
            [itemIds.get('safeguarding') ?? '']: {
              kind: 'yes_no',
              value: nth % 9 === 5 ? 'no' : 'yes',
            },
            [itemIds.get('numbers') ?? '']: {
              kind: 'short_text',
              value: `About ${String(8 + ((nth * 7) % 23))}`,
            },
          }),
          recorded_by: staff[visit.by],
          updated_by: staff[visit.by],
          created_at: at(visit.days - 10, 10),
        });
        await insert('assure.visit_member', {
          tenant_id: tenantId,
          visit_id: visitId,
          membership_id: staff[visit.by],
        });
        if (visit.delay === null) continue;
        const changed = [
          'made',
          'findings',
          ...(['running', 'safeguarding', 'numbers'] as const).map(
            (key) => `item.${itemIds.get(key) ?? ''}`,
          ),
        ];
        await send({
          visitId,
          organisation: group.organisation,
          days: visit.days,
          by: visit.by,
          delay: visit.delay,
          values: {
            status: 'applied',
            changed,
            ...(visit.clash === undefined
              ? {}
              : {
                  clashed: ['findings'],
                  ...(visit.clash === 'phone' ? { kept_phone: ['findings'] } : {}),
                  ...(visit.clash === 'rewritten' ? { rewritten: ['findings'] } : {}),
                  settled_at: at(visit.days + 1, 9, 45),
                  settled_by: staff[visit.by],
                }),
          },
        });
      }

      // The one waiting: a colleague wrote up the visit while the phone was still out.
      const { rows: made } = await client.query<{ id: string; organisation: string }>(
        `SELECT v.id, v.organisation_id AS organisation
           FROM assure.monitoring_visit v
           JOIN party.organisation o ON o.id = v.organisation_id
          WHERE o.name = 'Coldwell Staithes Men in Sheds' AND NOT v.planned`,
      );
      const [clash] = made;
      if (clash === undefined) throw new Error('The demo funder made no visit to clash over.');
      await send({
        visitId: clash.id,
        organisation: clash.organisation,
        days: -1,
        by: 'officer',
        delay: 50,
        // The digest of an answer nobody has now, so both sides count as changed.
        base: { findings: randomBytes(32).toString('base64url') },
        values: {
          status: 'waiting',
          changed: ['findings'],
          clashed: ['findings'],
          answers: JSON.stringify({
            findings:
              'Walked through the workshop on video with the chair. The laser cutter is installed and the insurer has confirmed cover in writing. Extraction fan still to be fitted, booked for next month.',
          }),
        },
      });
    },
  );
}
