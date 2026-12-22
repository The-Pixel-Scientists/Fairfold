// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Equality monitoring for the demo funder (ADR 0032), so the analyst's
// monitoring reports have answers to count. The Neighbourhood Fund's last
// four rounds (archive.ts) asked three questions from the question set after
// the application form, and most applicants answered: their answers go into
// grants.monitoring_response only, under consent, and are never printed,
// logged or copied. They are special category data even though synthetic.
//
// Four saved reports count them for the latest of those rounds, one by
// outcome and one by the furthest stage reached. Its age question has cells
// under the threshold, so the report shows suppression at work. A fifth
// report counts the Early 2026 round of the Digital
// Inclusion Fund, which asked no questions: with no answers under the
// minimum group, it is withheld whole.
//
// Every round here is closed, so no applicant meets the questions in the
// portal. The answers come from their own random stream, so the rest of the
// demo comes out as it always has.

import { randomUUID } from 'node:crypto';

import { configDiffSchemas } from '@pixel-scientists/domain/platform/settings';
import { parseDefinition, validateAnswers } from '@pixel-scientists/domain/forms';

import { insertRows } from '../../bulk.ts';
import { generator } from '../../volume.ts';
import { monitoringForm, PRIVACY_NOTICE_VERSION } from '../wave1/parts/monitoring.ts';
import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const SEED = 20_261_220;
const DAY = 86_400_000;
/** How many of the Neighbourhood Fund's rounds, the latest first, asked the questions. */
export const MONITORED_ROUNDS = 4;
/** About how many applicants in a hundred answered. */
const ANSWERED = 85;

/** Each question's answers, weighted as a mixed coastal area might answer them. */
const weights: Readonly<Record<string, readonly (readonly [option: string, weight: number])[]>> = {
  f_agegroup: [
    ['under_25', 3],
    ['25_34', 12],
    ['35_44', 20],
    ['45_54', 24],
    ['55_64', 22],
    ['65_over', 13],
    ['prefer_not_to_say', 6],
  ],
  f_ethnicgroup: [
    ['white', 78],
    ['asian', 7],
    ['black', 4],
    ['mixed', 3],
    ['other', 2],
    ['prefer_not_to_say', 6],
  ],
  f_sex: [
    ['female', 58],
    ['male', 37],
    ['prefer_not_to_say', 5],
  ],
};

/** An answer for each question, drawn by weight; a question is sometimes skipped. */
export function answersFrom(random: () => number): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const [question, options] of Object.entries(weights)) {
    if (random() < 0.03) continue;
    const total = options.reduce((sum, [, weight]) => sum + weight, 0);
    let roll = random() * total;
    for (const [option, weight] of options) {
      roll -= weight;
      if (roll < 0) {
        answers[question] = option;
        break;
      }
    }
  }
  return answers;
}

interface MonitoringReport {
  readonly name: string;
  readonly description: string;
  readonly question: string;
  readonly breakdown?: 'outcome' | 'stage_reached';
  readonly roundId: string;
}

export async function writeMonitoring(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const random = generator(SEED);
  const parsed = parseDefinition(monitoringForm);
  if (!parsed.success) throw new Error('The monitoring form is not a valid form.');

  const { rows: rounds } = await client.query<{
    id: string;
    title: string;
    published_at: Date;
  }>(
    `SELECT r.id, r.title, f.published_at
       FROM grants.round r
       JOIN grants.programme p ON p.id = r.programme_id
       JOIN grants.form_version f ON f.round_id = r.id AND f.version = 1
      WHERE p.title = 'Neighbourhood Fund'
      ORDER BY r.closes_at DESC
      LIMIT $1`,
    [MONITORED_ROUNDS],
  );
  if (rounds.length !== MONITORED_ROUNDS) throw new Error('The archive has too few rounds.');

  const responses: Record<string, unknown>[] = [];
  for (const round of [...rounds].reverse()) {
    const formVersionId = await insert('grants.form_version', {
      tenant_id: tenantId,
      round_id: round.id,
      version: 2,
      status: 'published',
      definition: parsed.data,
      published_at: round.published_at,
      published_by: manager,
    });
    await client.query('UPDATE grants.round SET monitoring_form_version_id = $2 WHERE id = $1', [
      round.id,
      formVersionId,
    ]);
    const { rows: applications } = await client.query<{ id: string }>(
      'SELECT id FROM grants.application WHERE round_id = $1 ORDER BY submitted_at, id',
      [round.id],
    );
    for (const { id } of applications) {
      if (random() * 100 >= ANSWERED) continue;
      const answers = answersFrom(random);
      if (validateAnswers(parsed.data, answers, 'submit').length > 0) {
        throw new Error('A demo monitoring response is not valid.');
      }
      responses.push({
        id: randomUUID(),
        tenant_id: tenantId,
        round_id: round.id,
        application_id: id,
        form_version_id: formVersionId,
        answers: JSON.stringify(answers),
        privacy_notice_version: PRIVACY_NOTICE_VERSION,
      });
    }
  }
  await insertRows(client, 'grants.monitoring_response', responses, {});

  const latest = rounds[0];
  const { rows: early } = await client.query<{ id: string }>(
    `SELECT r.id FROM grants.round r JOIN grants.programme p ON p.id = r.programme_id
      WHERE p.title = 'Digital Inclusion Fund' AND r.title = 'Early 2026'`,
  );
  if (latest === undefined || early[0] === undefined) {
    throw new Error('The demo has no round to report on.');
  }
  const reports: readonly MonitoringReport[] = [
    {
      name: `Applicants’ age, Neighbourhood Fund ${latest.title}`,
      description: 'How old the people who applied say they are. Small numbers are hidden.',
      question: 'f_agegroup',
      roundId: latest.id,
    },
    {
      name: `Applicants’ ethnic group, Neighbourhood Fund ${latest.title}`,
      description: 'The ethnic group the people who applied gave. Small numbers are hidden.',
      question: 'f_ethnicgroup',
      roundId: latest.id,
    },
    {
      name: `Awards by sex, Neighbourhood Fund ${latest.title}`,
      description:
        'Who was awarded a grant, by the sex they gave. In a round this size only the largest group can be shown.',
      question: 'f_sex',
      breakdown: 'outcome',
      roundId: latest.id,
    },
    {
      name: `How far applicants got, by sex, Neighbourhood Fund ${latest.title}`,
      description:
        'The furthest stage each application reached. Small stages are joined, and small groups are hidden.',
      question: 'f_sex',
      breakdown: 'stage_reached',
      roundId: latest.id,
    },
    {
      name: 'Applicants’ sex, Digital Inclusion Fund Early 2026',
      description:
        'A round of four applications, too few to show any figure: the report is withheld whole.',
      question: 'f_sex',
      roundId: early[0].id,
    },
  ];
  await backdated(
    client,
    [
      ['insight.report_definition', 'set_created_at'],
      ['insight.report_definition', 'set_updated_at'],
    ],
    async () => {
      const analyst = writer.member('analyst');
      for (const [index, report] of reports.entries()) {
        const saved = new Date(Date.now() - (60 - index * 5) * DAY);
        const filter = randomUUID();
        const group = randomUUID();
        const id = await insert('insight.report_definition', {
          tenant_id: tenantId,
          kind: 'monitoring',
          name: report.name,
          definition: JSON.stringify({
            description: report.description,
            source: report.question,
            groupBy: report.breakdown === undefined ? {} : { [group]: report.breakdown },
            filters: { [filter]: { field: 'round', operator: 'eq', value: report.roundId } },
          }),
          created_by: analyst,
          updated_by: analyst,
          created_at: saved,
          updated_at: saved,
        });
        const changes = [
          { path: 'name', from: null, to: report.name },
          { path: 'description', from: null, to: report.description },
          { path: 'source', from: null, to: report.question },
          ...(report.breakdown === undefined
            ? []
            : [{ path: `groupBy.${group}`, from: null, to: report.breakdown }]),
          // A filter's value is never in a diff, only its field and operator.
          { path: `filters.${filter}.field`, from: null, to: 'round' },
          { path: `filters.${filter}.operator`, from: null, to: 'eq' },
        ];
        await insert('app.config_version', {
          tenant_id: tenantId,
          entity_type: 'insight.report_definition',
          entity_id: id,
          version: 1,
          author_id: analyst,
          created_at: saved,
          diff: JSON.stringify({
            changes: configDiffSchemas['insight.report_definition'].parse(changes),
          }),
        });
      }
    },
  );
}
