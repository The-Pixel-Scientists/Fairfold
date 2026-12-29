// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Six-month reports from the live grants of the Neighbourhood Fund and the
// Harbour Community Pot, on the same
// form as the foundation's other reports, so that "How grants are doing" has
// answers to compare: most on track, some running late and a few that would
// like to talk. A grant with something wrong (standing.ts) says so here too.
//
// Reports from the round before last are all in and read. The last few of the
// newest are waiting to be read, or a few weeks late.

import { randomUUID } from 'node:crypto';

import { addDays, todayIn } from '@pixel-scientists/domain/platform';

import { insertRows } from '../../bulk.ts';
import { generator } from '../../volume.ts';
import type { PartWriter } from '../wave1/write.ts';
import { reportForm } from './awards.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const SEED = 20_270_108;
const TITLE = 'Six-month report';
/** Days after the award went out that the report is due. */
const DUE = 203;

type Row = Record<string, unknown>;

const WELL = [
  'The Thursday group has grown from nine people to twenty-two, and four of them now help to run it.',
  'We opened two weeks early. The first session was so full that people stood in the doorway.',
  'A man who had not left his flat for a year now comes twice a week and makes the tea.',
  'The school has asked us to run a second session, and is giving us the room for nothing.',
  'Thirty-one people finished the course. Six of them have found work since.',
  'We had planned for ten volunteers and have seventeen, most of them people who came along first.',
  'The new kitchen passed its inspection with five stars. We cooked for sixty at the harvest supper.',
  'Two groups that never spoke to each other now share the hall, the kettle and a noticeboard.',
  'The ramp is in. Three people who use wheelchairs have joined since it was finished.',
  'Every place was taken by half term, so we started a waiting list and then a second group.',
  'The council’s youth team has started sending people to us, which we did not expect.',
  'We asked everybody what they would change. Most of them asked for longer sessions.',
];

const HARDER = [
  'Getting volunteers checked has taken seven weeks, not three. We have started asking earlier.',
  'The bus was cut in September, so people from the far villages cannot get here. We are pricing a minibus.',
  'Our treasurer moved away. Two people share the job until the annual meeting.',
  'Materials cost more than we were quoted. We have bought second-hand and put off the last part.',
  'Fewer young people came than we planned for. We have moved the sessions to straight after school.',
  'The heating failed in November and we lost three weeks. We have made up two of them.',
];

const TROUBLE = [
  'We are not where we said we would be, and the plan needs to change. Could we talk before the end of the month?',
  'We have had to stop part of the work. We would rather tell you now than at the end.',
  'We cannot see how to finish by the date we agreed. Please could somebody ring us.',
];

export async function writeInterimReports(writer: PartWriter): Promise<void> {
  const { client, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const random = generator(SEED);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
  const whole = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  const now = Date.now();
  const today = todayIn('Europe/London', new Date());
  const ids: Record<string, string[]> = {};
  const bulk = (table: string, rows: readonly Row[]) =>
    insertRows(client, table, rows as Row[], ids);

  const { rows: grants } = await client.query<{
    id: string;
    applicant: string;
    round: string;
    released: string;
    due: string;
    trouble: boolean;
    pot: boolean;
  }>(
    `SELECT a.id, a.applicant_person_id AS applicant, a.round_id AS round,
            d.released_at::date::text AS released,
            (d.released_at::date + $2::int)::text AS due,
            EXISTS (SELECT 1 FROM grants.risk k JOIN grants.risk_review v ON v.risk_id = k.id
                     WHERE k.application_id = a.id AND v.likelihood * v.impact >= 15)
              OR coalesce((SELECT s.actual_minor > 1.3 * sum(b.contracted_minor)
                             FROM grants.spend_report s
                             JOIN grants.budget_line b ON b.application_id = s.application_id
                              AND make_date(b.year, b.quarter * 3, 1) <= s.period_end
                            WHERE s.application_id = a.id
                            GROUP BY s.id ORDER BY s.period_end DESC LIMIT 1), false) AS trouble,
            p.title = 'Harbour Community Pot' AS pot
       FROM grants.application a
       JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
       JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
       JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
       JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
      WHERE a.tenant_id = $1 AND p.title IN ('Neighbourhood Fund', 'Harbour Community Pot')
        AND EXISTS (SELECT 1 FROM grants.payment y WHERE y.application_id = a.id)
        AND d.outcome = 'accepted' AND d.released_at > now() - interval '350 days'
        AND NOT EXISTS (SELECT 1 FROM grants.closeout c WHERE c.application_id = a.id)
      ORDER BY d.released_at, o.name, a.submitted_at`,
    [tenantId, DUE],
  );
  await client.query('UPDATE grants.round SET report_form = $2 WHERE id = ANY ($1::uuid[])', [
    [...new Set(grants.map(({ round }) => round))],
    JSON.stringify(reportForm),
  ]);

  const reports: Row[] = [];
  const threads: Row[] = [];
  const links: Row[] = [];
  const messages: Row[] = [];
  const sent: Row[] = [];
  const newest = grants.findLast(({ due }) => due < today)?.due;
  for (const [index, grant] of grants.entries()) {
    const id = randomUUID();
    const recent = grant.due === newest;
    // In the newest round to report, one in ten is late and one in six is still to be read.
    const missing = grant.due >= today || (recent && index % 10 === 3);
    const unread = recent && index % 6 === 1;
    const base = {
      id,
      tenant_id: tenantId,
      application_id: grant.id,
      definition: JSON.stringify(reportForm),
      title: TITLE,
      due_on: grant.due,
      state: 'due',
      created_at: new Date(`${addDays(grant.released, 1)}T10:00:00Z`),
      created_by: manager,
    };
    if (missing) {
      reports.push({ ...base, answers: JSON.stringify({}), answers_saved_at: null });
      continue;
    }
    // About one in five came in after the day it was due.
    const days = grant.pot ? -3 : random() < 0.2 ? whole(1, 34) : -whole(0, 9);
    const due = Date.parse(`${grant.due}T00:00:00Z`);
    const sentAt = new Date(
      Math.min(due + days * DAY + whole(8 * 60, 21 * 60) * 60_000, now - DAY),
    );
    const roll = grant.pot ? 0 : random();
    const track = grant.trouble || roll > 0.97 ? 'no' : roll > 0.68 ? 'mostly' : 'yes';
    const agree =
      track === 'no'
        ? pick(['neither', 'disagree'])
        : track === 'mostly'
          ? pick(['agree', 'agree', 'neither'])
          : pick(['strongly_agree', 'strongly_agree', 'agree']);
    reports.push({
      ...base,
      answers: JSON.stringify({
        f_ontrack: track,
        f_difference: agree,
        f_people: whole(track === 'no' ? 6 : 14, track === 'no' ? 24 : 140),
        f_goingwell: pick(WELL),
        ...(track === 'yes' ? {} : { f_harder: pick(track === 'no' ? TROUBLE : HARDER) }),
      }),
      answers_saved_at: sentAt,
    });
    const reviewedAt = unread
      ? null
      : new Date(Math.min(sentAt.getTime() + whole(2, 14) * DAY, now));
    const thread = randomUUID();
    const message = randomUUID();
    threads.push({
      id: thread,
      tenant_id: tenantId,
      subject: `Progress report: ${TITLE}`,
      created_at: sentAt,
      staff_read_at: reviewedAt,
    });
    links.push({
      id: randomUUID(),
      tenant_id: tenantId,
      application_id: grant.id,
      thread_id: thread,
      about: 'report',
      progress_report_id: id,
      created_at: sentAt,
    });
    messages.push({
      id: message,
      tenant_id: tenantId,
      thread_id: thread,
      side: 'applicant',
      body: `Progress report sent: ${TITLE}. The funder reads it under Progress reports.`,
      author_membership_id: null,
      author_person_id: grant.applicant,
      created_at: sentAt,
    });
    sent.push({
      id,
      state: unread ? 'submitted' : 'accepted',
      submitted_at: sentAt,
      submitted_message_id: message,
      reviewed_at: reviewedAt,
      reviewed_by: unread ? null : manager,
    });
  }
  await bulk('grants.progress_report', reports);
  await backdated(
    client,
    [
      ['app.message_thread', 'set_created_at'],
      ['app.message', 'set_created_at'],
      ['grants.application_message', 'set_created_at'],
    ],
    async () => {
      await bulk('app.message_thread', threads);
      await bulk('grants.application_message', links);
      await bulk('app.message', messages);
    },
  );
  await client.query(
    `UPDATE grants.progress_report r
        SET state = s.state, submitted_at = s.submitted_at,
            submitted_message_id = s.submitted_message_id,
            reviewed_at = s.reviewed_at, reviewed_by = s.reviewed_by
       FROM jsonb_to_recordset($1::jsonb) AS s (
              id uuid, state text, submitted_at timestamptz, submitted_message_id uuid,
              reviewed_at timestamptz, reviewed_by uuid)
      WHERE r.id = s.id`,
    [JSON.stringify(sent)],
  );
}
