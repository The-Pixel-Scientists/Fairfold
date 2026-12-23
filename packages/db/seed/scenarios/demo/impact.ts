// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's outcomes (ADR 0051): one framework of three outcomes and
// nine indicators, the year's targets for the funder and for two of its
// programmes, the figures its programme manager recorded for the last two
// full quarters, the first figures from the group whose award was released,
// three learning notes, and figures grantees reported in the portal: one
// accepted, one the programme manager asked about, two waiting. One of the two
// is an answer in a progress report, whose form asks for the indicator. Every
// date is counted from the day the seed runs, and no note names a person.

import { randomUUID } from 'node:crypto';

import { configDiffSchemas } from '@pixel-scientists/domain/platform/settings';

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const day = (date: Date) => date.toISOString().slice(0, 10);
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);

/** The first day of the calendar quarter `back` quarters before the one the seed runs in. */
function quarterStart(back: number): Date {
  const now = new Date();
  const quarter = Math.floor(now.getUTCMonth() / 3) - back;
  return new Date(Date.UTC(now.getUTCFullYear(), quarter * 3, 1));
}

/** A period by its first day and the day after its last. */
const period = (from: Date, to: Date) => ({
  period_start: day(from),
  period_end: day(new Date(to.getTime() - DAY)),
});

/** The last two full quarters, and the survey quarter before them. */
const earlier = period(quarterStart(3), quarterStart(2));
const first = period(quarterStart(2), quarterStart(1));
const second = period(quarterStart(1), quarterStart(0));

/** The financial year, from April, that the first of the two quarters falls in. */
function financialYear() {
  const start = quarterStart(2);
  const year = start.getUTCMonth() >= 3 ? start.getUTCFullYear() : start.getUTCFullYear() - 1;
  return period(new Date(Date.UTC(year, 3, 1)), new Date(Date.UTC(year + 1, 3, 1)));
}

const DIGITAL = 'Digital Inclusion Fund';
const SKILLS = 'Skills for Tomorrow Fund';
/** The question of the funder's report form that asks for an indicator, and which one. */
const ASKED = { question: 'f_people', indicator: 'reached' };

const REPORTING_GROUP = 'Brantmoor Digital Den';

/**
 * Figures grantees sent from the portal (issue 116), by group: the
 * indicator, the figure, the grantee's note, and what has happened to it.
 */
const fromGrantees: readonly (readonly [
  group: string,
  indicator: string,
  value: number,
  note: string,
  state:
    | { readonly state: 'submitted' }
    | { readonly state: 'queried'; readonly question: string }
    | { readonly state: 'accepted' },
])[] = [
  [
    'Hollinsea Men’s Shed',
    'devices',
    34,
    'Laptops and tablets handed over at the café since it opened, counted from our loan book.',
    { state: 'accepted' },
  ],
  [
    'Hollinsea Men’s Shed',
    'reached',
    27,
    'People who came back for a second session this quarter.',
    { state: 'submitted' },
  ],
  [
    'Low Fellgate Young Carers',
    'reached',
    40,
    'Young carers with a tablet from us.',
    {
      state: 'queried',
      question:
        'Is that forty young carers in all since the grant began, or forty new this quarter? We count each person once a quarter.',
    },
  ],
];

type Unit = 'count' | 'people' | 'percentage' | 'money' | 'hours' | 'number';

interface Indicator {
  readonly key: string;
  readonly name: string;
  readonly unit: Unit;
  /** The funder's own word for what a count or a number counts. */
  readonly unitLabel?: string;
  readonly direction?: 'decrease';
  readonly aggregation: 'sum' | 'average' | 'latest';
  /** The year's target: last year's figure, the figure to reach, and the programme it is for, if one. */
  readonly target: readonly [baseline: number, target: number, programme?: string];
  /** The funder's own figures: for the two quarters, and for the survey quarter before them where there is one. */
  readonly measured: readonly [first: number, second: number, earlier?: number];
}

const outcomes: readonly {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly indicators: readonly Indicator[];
}[] = [
  {
    key: 'online',
    name: 'People can get online and use it with confidence',
    description:
      'Nobody in Hollinsea and the villages is shut out of work, learning, health or keeping in touch by not being online.',
    indicators: [
      {
        key: 'reached',
        name: 'People supported to get online',
        unit: 'people',
        aggregation: 'sum',
        target: [310, 400, DIGITAL],
        measured: [86, 112],
      },
      {
        key: 'devices',
        name: 'Devices lent or given',
        unit: 'count',
        unitLabel: 'devices',
        aggregation: 'sum',
        target: [96, 150, DIGITAL],
        measured: [30, 41],
      },
      {
        key: 'confident',
        name: 'People who say they feel confident online',
        unit: 'percentage',
        aggregation: 'latest',
        target: [52, 70],
        measured: [57.5, 61, 52],
      },
      {
        key: 'wait',
        name: 'Wait for a device loan',
        unit: 'number',
        unitLabel: 'days',
        direction: 'decrease',
        aggregation: 'average',
        target: [14, 5],
        measured: [11, 8.5],
      },
    ],
  },
  {
    key: 'skills',
    name: 'People gain skills that lead to good local jobs',
    description:
      'People of every age learn the science, technology, maths and enterprise skills the coast’s growing industries need.',
    indicators: [
      {
        key: 'learners',
        name: 'Learners who finish a course',
        unit: 'people',
        aggregation: 'sum',
        target: [140, 250, SKILLS],
        measured: [38, 52],
      },
      {
        key: 'learning',
        name: 'Learning delivered',
        unit: 'hours',
        aggregation: 'sum',
        target: [1_850, 3_000, SKILLS],
        measured: [512.5, 640],
      },
      {
        key: 'match',
        name: 'Match funding raised by the groups we fund',
        unit: 'money',
        aggregation: 'sum',
        // Money is whole pence.
        target: [18_400_00, 25_000_00],
        measured: [4_250_00, 6_900_00],
      },
    ],
  },
  {
    key: 'together',
    name: 'Neighbours meet who would not otherwise',
    description:
      'The work we fund mixes ages, estates and backgrounds, so that people know more of their neighbours than they did.',
    indicators: [
      {
        key: 'sessions',
        name: 'Sessions that bring different groups together',
        unit: 'count',
        unitLabel: 'sessions',
        aggregation: 'sum',
        target: [64, 120],
        measured: [22, 31],
      },
      {
        key: 'belong',
        name: 'People who say they belong in their neighbourhood',
        unit: 'percentage',
        aggregation: 'latest',
        target: [58, 65],
        measured: [59, 60.5, 58],
      },
    ],
  },
];

/** The first figures from the group whose award was released, by indicator. */
const reported: Readonly<Record<string, number>> = { reached: 23, devices: 18 };

/** What the funder has learnt: the outcome it is about, if one, days from seeding, and the note. */
const notes: readonly (readonly [outcome: string | null, days: number, body: string])[] = [
  [
    'online',
    -41,
    'A loan without a first sit-down hour rarely sticks. Groups that pair every device with an hour beside someone see most borrowers still online three months later; groups that hand devices over see about half come back unused.',
  ],
  [
    'together',
    -19,
    'Mixed sessions work when the activity is the draw, not the mixing. A repair café brings in people a "community event" never would, and they stay to talk.',
  ],
  [
    null,
    -6,
    'We count a person once in a programme, not once for every session. Two groups were sending attendances, so we now ask for both figures and record the number of people.',
  ],
];

export async function writeImpact(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const by = { created_by: manager, updated_by: manager };

  const { rows: programmes } = await client.query<{ id: string; title: string }>(
    'SELECT id, title FROM grants.programme',
  );
  const programme = (title: string | undefined): string | null => {
    if (title === undefined) return null;
    const id = programmes.find((row) => row.title === title)?.id;
    if (id === undefined) throw new Error(`The demo funder has no programme ${title}.`);
    return id;
  };
  const { rows: awarded } = await client.query<{ id: string }>(
    `SELECT a.id FROM grants.application a
       JOIN grants.round r ON r.id = a.round_id
       JOIN grants.programme p ON p.id = r.programme_id
       JOIN party.organisation o ON o.id = a.organisation_id
       JOIN grants.decision d ON d.application_id = a.id
      WHERE o.name = $1 AND p.title = $2 AND d.released_at IS NOT NULL`,
    [REPORTING_GROUP, DIGITAL],
  );
  const application = awarded[0]?.id;
  if (application === undefined)
    throw new Error(`The demo funder has released no award to ${REPORTING_GROUP}.`);

  const name = 'Connected communities';
  const description =
    'What our grants work towards over the three years of our strategy: people online, people skilled, and neighbours who know each other.';
  const frameworkId = await insert('impact.framework', {
    tenant_id: tenantId,
    name,
    description,
    ...by,
  });
  const changes: { path: string; from: null; to: string }[] = [
    { path: 'name', from: null, to: name },
    { path: 'description', from: null, to: description },
  ];
  const indicators = new Map<string, string>();
  const outcomeIds = new Map<string, string>();
  let position = 0;
  for (const [index, outcome] of outcomes.entries()) {
    // An outcome and an indicator take the id the framework's editor gave them.
    const outcomeId = await insert('impact.outcome', {
      tenant_id: tenantId,
      id: randomUUID(),
      framework_id: frameworkId,
      name: outcome.name,
      description: outcome.description,
      position: index,
    });
    outcomeIds.set(outcome.key, outcomeId);
    changes.push(
      { path: `outcomes.${outcomeId}.name`, from: null, to: outcome.name },
      { path: `outcomes.${outcomeId}.description`, from: null, to: outcome.description },
    );
    for (const indicator of outcome.indicators) {
      const direction = indicator.direction ?? 'increase';
      const id = await insert('impact.indicator', {
        tenant_id: tenantId,
        id: randomUUID(),
        framework_id: frameworkId,
        outcome_id: outcomeId,
        name: indicator.name,
        unit: indicator.unit,
        unit_label: indicator.unitLabel ?? '',
        direction,
        aggregation: indicator.aggregation,
        position: position++,
      });
      indicators.set(indicator.key, id);
      const path = `indicators.${id}`;
      changes.push(
        { path: `${path}.outcome`, from: null, to: outcomeId },
        { path: `${path}.name`, from: null, to: indicator.name },
        { path: `${path}.unit`, from: null, to: indicator.unit },
        { path: `${path}.direction`, from: null, to: direction },
        { path: `${path}.aggregation`, from: null, to: indicator.aggregation },
      );
      if (indicator.unitLabel !== undefined) {
        changes.push({ path: `${path}.unitLabel`, from: null, to: indicator.unitLabel });
      }
    }
  }
  // The framework's first configuration version, as the console records one (rule 10).
  await insert('app.config_version', {
    tenant_id: tenantId,
    entity_type: 'impact.framework',
    entity_id: frameworkId,
    version: 1,
    author_id: manager,
    diff: JSON.stringify({ changes: configDiffSchemas['impact.framework'].parse(changes) }),
  });

  const year = financialYear();
  const figure = (key: string) => {
    const id = indicators.get(key);
    if (id === undefined) throw new Error(`The demo framework has no indicator ${key}.`);
    return { tenant_id: tenantId, framework_id: frameworkId, indicator_id: id };
  };
  for (const { key, target } of outcomes.flatMap((outcome) => outcome.indicators)) {
    const [baseline, value, title] = target;
    await insert('impact.target', {
      ...figure(key),
      programme_id: programme(title),
      ...year,
      baseline,
      target: value,
      ...by,
    });
  }

  await backdated(
    client,
    [
      ['impact.result', 'set_created_at'],
      ['impact.learning_note', 'set_created_at'],
      ['impact.reported_figure', 'set_created_at'],
    ],
    async () => {
      const recorded = { recorded_by: manager, updated_by: manager };
      /** Three weeks after a period ends, and never later than yesterday. */
      const after = (end: string) =>
        new Date(Math.min(new Date(end).getTime() + 21 * DAY, Date.now() - DAY));
      for (const { key, measured } of outcomes.flatMap((outcome) => outcome.indicators)) {
        const [inFirst, inSecond, before] = measured;
        const figures: (readonly [typeof first, number, string])[] = [
          [first, inFirst, ''],
          [second, inSecond, ''],
        ];
        if (before !== undefined) {
          figures.unshift([
            earlier,
            before,
            'From grantees’ first reports, before the year began.',
          ]);
        }
        for (const [when, value, note] of figures) {
          await insert('impact.result', {
            ...figure(key),
            programme_id: null,
            ...when,
            value,
            note,
            ...recorded,
            created_at: after(when.period_end),
          });
        }
      }
      for (const [key, value] of Object.entries(reported)) {
        await insert('impact.result', {
          ...figure(key),
          programme_id: programme(DIGITAL),
          application_id: application,
          source: 'monitoring_report',
          period_start: day(daysFromNow(-28)),
          period_end: day(daysFromNow(-7)),
          value,
          note: 'Early figures the group sent by email after its first four weeks. The written report is still to come.',
          ...recorded,
          created_at: daysFromNow(-5),
        });
      }
      // What grantees reported in the portal, each against its own released award.
      for (const [group, key, value, note, review] of fromGrantees) {
        const { rows: grantee } = await client.query<{ id: string; membership: string }>(
          `SELECT a.id, m.id AS membership
             FROM grants.application a
             JOIN grants.round r ON r.id = a.round_id
             JOIN grants.programme p ON p.id = r.programme_id
             JOIN party.organisation o ON o.id = a.organisation_id
             JOIN grants.decision d ON d.application_id = a.id
             JOIN party.person pe ON pe.id = a.applicant_person_id
             JOIN app.membership m ON m.user_id = pe.user_id AND m.tenant_id = a.tenant_id
            WHERE o.name = $1 AND p.title = $2 AND d.outcome = 'accepted'
              AND d.released_at IS NOT NULL AND 'applicant' = ANY (m.roles)`,
          [group, DIGITAL],
        );
        const own = grantee[0];
        if (own === undefined)
          throw new Error(`The demo funder has released no award to ${group}.`);
        const sent = daysFromNow(review.state === 'submitted' ? -2 : -9);
        const reviewedAt = review.state === 'submitted' ? null : daysFromNow(-6);
        let resultId: string | null = null;
        if (review.state === 'accepted') {
          resultId = await insert('impact.result', {
            ...figure(key),
            programme_id: programme(DIGITAL),
            application_id: own.id,
            report_id: await acceptedReport(client, own.id),
            source: 'monitoring_report',
            ...second,
            value,
            note,
            ...recorded,
            created_at: reviewedAt,
          });
        }
        await insert('impact.reported_figure', {
          ...figure(key),
          application_id: own.id,
          programme_id: programme(DIGITAL),
          ...second,
          value,
          note,
          state: review.state,
          question: review.state === 'queried' ? review.question : '',
          result_id: resultId,
          reported_by: own.membership,
          reviewed_by: reviewedAt === null ? null : manager,
          reviewed_at: reviewedAt,
          created_at: sent,
        });
      }
      await askInReports(client, frameworkId, indicators.get(ASKED.indicator), programme(DIGITAL));
      for (const report of await sentAnswers(client, programme(DIGITAL))) {
        await insert('impact.reported_figure', {
          ...figure(ASKED.indicator),
          application_id: report.application_id,
          programme_id: programme(DIGITAL),
          report_id: report.id,
          period_start: day(report.covers_from),
          period_end: day(report.covers_to),
          value: report.people,
          note: '',
          state: 'submitted',
          reported_by: report.membership,
          created_at: report.submitted_at,
        });
      }
      for (const [outcome, days, body] of notes) {
        await insert('impact.learning_note', {
          tenant_id: tenantId,
          framework_id: frameworkId,
          outcome_id: outcome === null ? null : outcomeIds.get(outcome),
          body,
          created_by: manager,
          created_at: daysFromNow(days),
        });
      }
    },
  );
}

type Client = PartWriter['client'];

/** The latest report the funder has accepted from a grant, which its accepted figures came in. */
async function acceptedReport(client: Client, applicationId: string): Promise<string | null> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM grants.progress_report
      WHERE application_id = $1 AND state = 'accepted' ORDER BY due_on DESC LIMIT 1`,
    [applicationId],
  );
  return rows[0]?.id ?? null;
}

/** Asks for the indicator in the programme's report form, and in each report already on that form. */
async function askInReports(
  client: Client,
  frameworkId: string,
  indicatorId: string | undefined,
  programmeId: string | null,
): Promise<void> {
  const asks = (definition: string) => `(
    SELECT jsonb_set(${definition}, '{sections}', jsonb_agg(
      jsonb_set(section, '{fields}', (
        SELECT jsonb_agg(CASE WHEN field ->> 'id' = $2 THEN field || $3::jsonb ELSE field END
                         ORDER BY place)
          FROM jsonb_array_elements(section -> 'fields') WITH ORDINALITY AS f (field, place)))
      ORDER BY position))
      FROM jsonb_array_elements(${definition} -> 'sections') WITH ORDINALITY AS s (section, position))`;
  const values = [
    programmeId,
    ASKED.question,
    JSON.stringify({ measures: { frameworkId, indicatorId } }),
  ];
  await client.query(
    `UPDATE grants.round SET report_form = ${asks('report_form')}
      WHERE programme_id = $1 AND report_form IS NOT NULL`,
    values,
  );
  await client.query(
    `UPDATE grants.progress_report r SET definition = ${asks('r.definition')}
       FROM grants.application a JOIN grants.round o ON o.id = a.round_id
      WHERE a.id = r.application_id AND o.programme_id = $1 AND r.definition IS NOT NULL`,
    values,
  );
}

interface SentAnswer {
  id: string;
  application_id: string;
  membership: string;
  people: number;
  covers_from: Date;
  covers_to: Date;
  submitted_at: Date;
}

/** The answers in reports sent and not yet read, each over the six months to its due date. */
async function sentAnswers(client: Client, programmeId: string | null): Promise<SentAnswer[]> {
  await client.query(
    `UPDATE grants.progress_report r
        SET covers_from = (r.due_on - interval '6 months')::date + 1, covers_to = r.due_on
       FROM grants.application a JOIN grants.round o ON o.id = a.round_id
      WHERE a.id = r.application_id AND o.programme_id = $1 AND r.state = 'submitted'`,
    [programmeId],
  );
  const { rows } = await client.query<SentAnswer>(
    `SELECT r.id, r.application_id, m.id AS membership, (r.answers ->> $2)::integer AS people,
            r.covers_from, r.covers_to, r.submitted_at
       FROM grants.progress_report r
       JOIN grants.application a ON a.id = r.application_id
       JOIN grants.round o ON o.id = a.round_id
       JOIN party.person p ON p.id = a.applicant_person_id
       JOIN app.membership m ON m.user_id = p.user_id AND m.tenant_id = a.tenant_id
      WHERE o.programme_id = $1 AND r.state = 'submitted' AND 'applicant' = ANY (m.roles)`,
    [programmeId, ASKED.question],
  );
  return rows;
}
