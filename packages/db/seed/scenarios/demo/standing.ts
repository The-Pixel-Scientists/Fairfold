// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the demo's live grants are getting on: the dates agreed for each, what
// the money was meant to be spent on quarter by quarter and what has been
// spent, and what could go wrong. Dashboards rate each grant from these, so
// most are fine, about one in five needs watching and about one in ten is in
// trouble, and each programme has troubles of its own:
//
//   Neighbourhood Fund: late reports at the end of the oldest round, and a
//     few grants spending much faster or slower than planned.
//   Digital Inclusion Fund: reports, and a payment nobody has sent on, both
//     written with the awards (awards.ts).
//   Coast Fellowships: one past its end date, and one the team marked amber.
//   Harbour Community Pot: all of them on time.
//
// PLANS says how many of the Neighbourhood Fund's grants have each trouble.

import { addDays, todayIn } from '@pixel-scientists/domain/platform';
import { randomUUID } from 'node:crypto';

import { insertRows } from '../../bulk.ts';
import { generator } from '../../volume.ts';
import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const SEED = 20_270_101;
const GENERAL = 'Neighbourhood Fund';

/** How a grant's spending compares with its plan so far, and how many grants spend that way. */
const PLANS = {
  /** Spent far more than planned. */
  over: { share: [1.42, 1.6], grants: 3 },
  /** Running a little ahead of the plan. */
  ahead: { share: [1.14, 1.22], grants: 5 },
  /** Well behind it. */
  behind: { share: [0.62, 0.74], grants: 8 },
  steady: { share: [0.93, 1.04], grants: Number.POSITIVE_INFINITY },
} as const;

type Row = Record<string, unknown>;

interface Live {
  readonly id: string;
  readonly programme: string;
  readonly round: string;
  readonly organisation: string;
  readonly awardMinor: number;
  readonly released: string;
  readonly reported: string | null;
  readonly reportDue: string | null;
  readonly dated: boolean;
}

/** Months on from a date, as an agreement counts them: the last day of a grant is the day before. */
function monthsOn(date: string, months: number): string {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() + months);
  return at.toISOString().slice(0, 10);
}

const quarterOf = (date: string) => ({
  year: Number(date.slice(0, 4)),
  quarter: Math.ceil(Number(date.slice(5, 7)) / 3),
});

/** The last day of the quarter `ahead` quarters after the one holding `date`. */
function quarterEnd(date: string, ahead: number): string {
  const { year, quarter } = quarterOf(date);
  return new Date(Date.UTC(year, (quarter + ahead) * 3, 0)).toISOString().slice(0, 10);
}

interface Risk {
  readonly category:
    'delivery' | 'financial' | 'safeguarding' | 'compliance' | 'reputation' | 'fraud';
  readonly title: string;
  readonly description: string;
  readonly mitigation: string;
  /** Likelihood and impact at each review, oldest first. */
  readonly scores: readonly (readonly [likelihood: number, impact: number])[];
  readonly status?: 'managed' | 'closed';
}

/** Written once each, on grants of the general fund. The first three are the ones to worry about. */
const RISKS: readonly Risk[] = [
  {
    category: 'delivery',
    title: 'The building may close before the project ends',
    description: 'The landlord has given notice on the hall. The group has until March to move.',
    mitigation: 'Two other halls visited. A decision is due by the end of January.',
    scores: [
      [2, 5],
      [4, 5],
    ],
  },
  {
    category: 'financial',
    title: 'The group’s other funder has pulled out',
    description: 'Half the project worker’s pay came from another grant, which ends early.',
    mitigation: 'The trustees are looking at fewer sessions. We have asked for a new budget.',
    scores: [
      [3, 4],
      [5, 4],
    ],
  },
  {
    category: 'safeguarding',
    title: 'Sessions running without a trained lead',
    description: 'The safeguarding lead left in October and nobody has been trained since.',
    mitigation: 'Sessions with under-18s are paused until the new lead has done her course.',
    scores: [[4, 5]],
  },
  {
    category: 'delivery',
    title: 'The project worker is off sick',
    description: 'One person runs every session, and she is off until February.',
    mitigation: 'Volunteers are covering two sessions out of three.',
    scores: [[4, 3]],
  },
  {
    category: 'delivery',
    title: 'Building work is waiting for a permit',
    description: 'The council has asked for new drawings of the ramp.',
    mitigation: 'Drawings sent in December. The builder can hold the price until April.',
    scores: [
      [4, 4],
      [3, 4],
    ],
  },
  {
    category: 'financial',
    title: 'Prices for timber have gone up',
    description: 'The quote for the workshop benches is a fifth higher than in the application.',
    mitigation: 'The group will buy second-hand where it can.',
    scores: [[4, 3]],
  },
  {
    category: 'delivery',
    title: 'Fewer people coming than planned',
    description: 'Eleven people a week on average, against a plan of twenty.',
    mitigation: 'Sessions moved from Friday to Tuesday, when the lunch club meets.',
    scores: [
      [4, 2],
      [4, 3],
    ],
  },
  {
    category: 'compliance',
    title: 'Accounts are late with the regulator',
    description: 'The last annual return is two months overdue.',
    mitigation: 'The treasurer says it will be in by the end of the month.',
    scores: [[3, 4]],
  },
  {
    category: 'financial',
    title: 'One person can sign cheques alone',
    description: 'Found on the visit in the autumn. The bank needs two signatures.',
    mitigation: 'New mandate signed and sent to the bank.',
    scores: [[2, 4]],
  },
  {
    category: 'delivery',
    title: 'The minibus is off the road',
    description: 'It failed its test, and half the members need a lift.',
    mitigation: 'The school lends its bus on Wednesdays.',
    scores: [[3, 3]],
  },
  {
    category: 'safeguarding',
    title: 'New volunteers waiting for checks',
    description: 'Four volunteers have started and their checks are not back.',
    mitigation: 'They work alongside somebody who is checked until then.',
    scores: [[2, 4]],
  },
  {
    category: 'reputation',
    title: 'Neighbours have complained about noise',
    description: 'Two letters to the council about the band’s practice nights.',
    mitigation: 'Practice ends at nine, and the group has met both neighbours.',
    scores: [[3, 2]],
    status: 'managed',
  },
  {
    category: 'compliance',
    title: 'Food hygiene certificate has run out',
    description: 'The kitchen’s certificate ended in November.',
    mitigation: 'An inspection is booked. Cold food only until then.',
    scores: [[3, 3]],
  },
  {
    category: 'fraud',
    title: 'Tools lent out and not returned',
    description: 'Three drills and a sander are missing from the tool library.',
    mitigation: 'Every loan now needs a name, an address and a deposit.',
    scores: [
      [3, 2],
      [2, 2],
    ],
    status: 'managed',
  },
  {
    category: 'delivery',
    title: 'Two trustees have stood down',
    description: 'Three are left, which is the fewest the constitution allows.',
    mitigation: 'Two people have agreed to stand at the January meeting.',
    scores: [[2, 3]],
  },
  {
    category: 'delivery',
    title: 'Outdoor sessions depend on the weather',
    description: 'Six sessions have been called off since October.',
    mitigation: 'A room is booked for wet days from January.',
    scores: [[4, 1]],
    status: 'managed',
  },
  {
    category: 'financial',
    title: 'Heating bill higher than budgeted',
    description: 'The hall’s winter bill is £400 over the plan.',
    mitigation: 'Paid from the group’s own reserves.',
    scores: [[3, 1]],
    status: 'managed',
  },
  {
    category: 'reputation',
    title: 'Our logo is missing from the group’s posters',
    description: 'The agreement asks for it.',
    mitigation: 'Sent them the logo again.',
    scores: [[2, 1]],
    status: 'closed',
  },
];

/** What a risk on a fellowship is about, since the general fund's do not fit one. */
const FELLOW_RISK: Risk = {
  category: 'delivery',
  title: 'The host has cut the fellow’s desk days',
  description: 'The museum can only offer three days a week from January, not five.',
  mitigation: 'The archive has offered a desk for the other two. Callum is checking the cost.',
  scores: [
    [3, 4],
    [2, 3],
  ],
};

export async function writeStanding(writer: PartWriter): Promise<void> {
  const { client, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const today = todayIn('Europe/London', new Date());
  const random = generator(SEED);
  const between = (low: number, high: number) => low + random() * (high - low);
  const ids: Record<string, string[]> = {};
  const bulk = (table: string, rows: readonly Row[]) =>
    insertRows(client, table, rows as Row[], ids);

  // Every grant that is under way: released, its agreement accepted if it has one, and not closed.
  const { rows: live } = await client.query<Live>(
    `SELECT a.id, p.title AS programme, r.title AS round, o.name AS organisation,
            d.amount_minor::float8 AS "awardMinor", d.released_at::date::text AS released,
            (SELECT max(g.submitted_at)::date::text FROM grants.progress_report g
              WHERE g.application_id = a.id AND g.state = 'accepted') AS reported,
            (SELECT min(g.due_on)::text FROM grants.progress_report g
              WHERE g.application_id = a.id AND g.state = 'due') AS "reportDue",
            EXISTS (SELECT 1 FROM grants.grant_dates g WHERE g.application_id = a.id) AS dated
       FROM grants.application a
       JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
       JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
       JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
       JOIN party.organisation o ON o.tenant_id = a.tenant_id
                                AND o.id = coalesce(a.organisation_id, a.host_organisation_id)
      WHERE a.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM grants.agreement g
                         WHERE g.application_id = a.id AND g.state <> 'accepted')
        AND NOT EXISTS (SELECT 1 FROM grants.closeout c WHERE c.application_id = a.id)
      ORDER BY d.released_at, o.name, a.submitted_at`,
    [tenantId],
  );

  const general = live.filter(({ programme }) => programme === GENERAL);
  const dates: Row[] = [];
  const agreed = (id: string, starts: string, ends: string, ended: string | null) =>
    dates.push({
      id: randomUUID(),
      tenant_id: tenantId,
      application_id: id,
      starts_on: starts,
      ends_on: ends,
      started_on: starts <= today ? starts : null,
      ended_on: ended,
      created_by: manager,
      updated_by: manager,
    });

  // Three of the round before were for nine months, and two of those have run over.
  let short = 0;
  for (const grant of general) {
    const starts = addDays(grant.released, 21);
    if (grant.reported !== null || grant.reportDue === null) {
      // Finished and reported on, and waiting to be closed.
      const ends = addDays(monthsOn(starts, 11), -1);
      agreed(grant.id, starts, ends, ends);
    } else if (grant.reportDue < today) {
      agreed(grant.id, starts, addDays(monthsOn(starts, 11), -1), null);
    } else if (monthsOn(starts, 9) < today && short < 3) {
      short += 1;
      const ends = addDays(monthsOn(starts, 9), -1);
      agreed(grant.id, starts, ends, short <= 2 ? null : ends);
    } else agreed(grant.id, starts, addDays(monthsOn(starts, 12), -1), null);
  }
  const { rows: fellowships } = await client.query<{ id: string; starts: string; ends: string }>(
    `SELECT application_id AS id, starts_on::text AS starts, ends_on::text AS ends
       FROM grants.fellowship WHERE tenant_id = $1`,
    [tenantId],
  );
  for (const { id, starts, ends } of fellowships) {
    if (live.some((grant) => grant.id === id && !grant.dated))
      agreed(id, starts, ends, ends < today ? ends : null);
  }
  for (const grant of live.filter(({ programme }) => programme === 'Harbour Community Pot')) {
    const starts = addDays(grant.released, 28);
    agreed(grant.id, starts, addDays(monthsOn(starts, 15), -1), null);
  }
  await bulk('grants.grant_dates', dates);
  // One that ended early, months ago, is closed, and what was not paid is given up.
  await client.query(
    `INSERT INTO grants.closeout
       (tenant_id, application_id, award_minor, paid_minor, released_minor, underspend_minor,
        closed_at, closed_by)
     SELECT f.tenant_id, f.application_id, d.amount_minor, y.paid, d.amount_minor - y.paid, 0,
            f.ends_on + interval '30 days 14 hours', $2
       FROM grants.fellowship f
       JOIN grants.decision d ON d.tenant_id = f.tenant_id AND d.application_id = f.application_id
      CROSS JOIN LATERAL (
              SELECT sum(amount_minor) AS paid FROM grants.payment
               WHERE tenant_id = f.tenant_id AND application_id = f.application_id
                 AND paid_on IS NOT NULL) y
      WHERE f.tenant_id = $1 AND f.ends_on < current_date - 100`,
    [tenantId, manager],
  );

  // Spending by quarter, for grants big enough to be asked for it, and still going.
  const spending = general.filter(
    ({ awardMinor, reported, reportDue }) =>
      awardMinor > 5_000_00 && reported === null && reportDue !== null && reportDue > today,
  );
  const ways = (['over', 'ahead', 'behind'] as const).flatMap((way) =>
    Array.from({ length: PLANS[way].grants }, () => way),
  );
  // Spread through the list, and only where at least two quarters have been reported.
  const seasoned = spending.filter(({ released }) => quarterEnd(released, 1) < today);
  const step = seasoned.length / ways.length;
  const wayOf = new Map(
    ways.map((way, index) => [seasoned[Math.floor(((index * 7) % ways.length) * step)]?.id, way]),
  );
  const { rows: budget } = await client.query<{
    id: string;
    application: string;
    category: string;
    planned: number;
    contracted: number;
  }>(
    `SELECT id, application_id AS application, category, planned_minor::float8 AS planned,
            contracted_minor::float8 AS contracted
       FROM grants.budget_line WHERE tenant_id = $1 AND application_id = ANY ($2::uuid[])
      ORDER BY application_id, position`,
    [tenantId, spending.map(({ id }) => id)],
  );
  const linesOf = Map.groupBy(budget, ({ application }) => application);
  const lines: Row[] = [];
  const reports: Row[] = [];
  const QUARTERS = 4;
  for (const grant of spending) {
    const parts = linesOf.get(grant.id) ?? [];
    const starts = addDays(grant.released, 21);
    const { share } = PLANS[wayOf.get(grant.id) ?? 'steady'];
    const pace = between(share[0], share[1]);
    const ends = Array.from({ length: QUARTERS }, (_, ahead) => quarterEnd(starts, ahead));
    const past = ends.filter((end) => addDays(end, 10) < today).length;
    /** A quarter of each cost, to the pound, with what is left over in the last. */
    const quarterOfCost = (total: number, ahead: number) => {
      const each = Math.floor(total / QUARTERS / 100) * 100;
      return ahead === QUARTERS - 1 ? total - each * (QUARTERS - 1) : each;
    };
    const planned = ends.flatMap((end, ahead) =>
      parts.map((part) => ({
        category: part.category,
        ...quarterOf(end),
        plannedMinor: quarterOfCost(part.planned, ahead),
        contractedMinor: quarterOfCost(part.contracted, ahead),
        actualMinor:
          ahead < past
            ? Math.round(
                (quarterOfCost(part.contracted, ahead) * pace * between(0.95, 1.05)) / 100,
              ) * 100
            : null,
        ahead,
      })),
    );
    for (const [position, line] of planned.entries()) {
      lines.push({
        id: randomUUID(),
        tenant_id: tenantId,
        application_id: grant.id,
        category: line.category,
        year: line.year,
        quarter: line.quarter,
        planned_minor: line.plannedMinor,
        contracted_minor: line.contractedMinor,
        actual_minor: line.actualMinor,
        position: position + 1,
        created_by: manager,
      });
    }
    for (let quarter = 0; quarter < past; quarter += 1) {
      const end = ends[quarter] ?? today;
      const reported = planned.map((line) => ({
        category: line.category,
        year: line.year,
        quarter: line.quarter,
        committedMinor: line.contractedMinor,
        actualMinor: line.ahead <= quarter ? (line.actualMinor ?? 0) : 0,
      }));
      const sent = new Date(Date.parse(`${addDays(end, 3)}T09:00:00Z`) + between(0, 6 * DAY));
      reports.push({
        id: randomUUID(),
        tenant_id: tenantId,
        application_id: grant.id,
        period_end: end,
        actual_minor: reported.reduce((sum, line) => sum + line.actualMinor, 0),
        committed_minor: reported.reduce((sum, line) => sum + line.committedMinor, 0),
        lines: JSON.stringify(reported),
        reported_by: manager,
        created_at: sent,
        updated_at: sent,
      });
    }
  }
  await client.query('DELETE FROM grants.budget_line WHERE id = ANY ($1::uuid[])', [
    budget.map(({ id }) => id),
  ]);
  await bulk('grants.budget_line', lines);

  // Risks, on grants that spend steadily, so that no one grant has every trouble.
  const calm = spending.filter(({ id }) => !wayOf.has(id));
  const every = Math.max(1, Math.floor(calm.length / RISKS.length));
  const owners = [manager, writer.member('due_diligence_officer')];
  const risks: Row[] = [];
  const reviews: Row[] = [];
  const raise = (application: string, risk: Risk, index: number) => {
    const id = randomUUID();
    const owner = owners[index % owners.length] ?? manager;
    const raised = new Date(Date.now() - (48 + ((index * 37) % 150)) * DAY);
    risks.push({
      id,
      tenant_id: tenantId,
      application_id: application,
      category: risk.category,
      title: risk.title,
      description: risk.description,
      owner_id: owner,
      created_by: owner,
      updated_by: owner,
      created_at: raised,
      updated_at: raised,
    });
    for (const [turn, [likelihood, impact]] of risk.scores.entries()) {
      const last = turn === risk.scores.length - 1;
      reviews.push({
        id: randomUUID(),
        tenant_id: tenantId,
        risk_id: id,
        likelihood,
        impact,
        status: last ? (risk.status ?? 'open') : 'open',
        mitigation: risk.mitigation,
        review_on:
          risk.status === 'closed' && last ? null : addDays(today, 12 + ((index * 11) % 70)),
        reviewed_by: owner,
        created_at: new Date(raised.getTime() + turn * 45 * DAY),
      });
    }
  };
  for (const [index, risk] of RISKS.entries()) {
    const grant = calm[index * every];
    if (grant !== undefined) raise(grant.id, risk, index);
  }
  const fellow = live.findLast(
    ({ programme, organisation }) =>
      programme === 'Coast Fellowships' && organisation === 'Hollinsea Maritime Museum',
  );
  if (fellow !== undefined) raise(fellow.id, FELLOW_RISK, RISKS.length);

  // Two ratings the team set itself: one better than worked out, and one worse.
  const safeguarding = risks.find(({ category }) => category === 'safeguarding');
  const fellowship = live.find(
    ({ programme, round, organisation }) =>
      programme === 'Coast Fellowships' &&
      round === '2026' &&
      organisation === 'Coldwell Marine Station',
  );
  const byHand = [
    {
      application: safeguarding?.['application_id'],
      rating: 'amber',
      reason:
        'Sessions with under-18s are paused and the new lead starts her course on Monday. We ring them every Friday until she has finished it.',
      set: -6,
      until: 36,
    },
    {
      application: fellowship?.id,
      rating: 'amber',
      reason:
        'The fellow’s mentor has left the station. Nothing is late, and we want to see a new mentor in place before we call this green.',
      set: -13,
      until: 42,
    },
  ].map(({ application, rating, reason, set, until }) => ({
    id: randomUUID(),
    tenant_id: tenantId,
    application_id: application,
    rating,
    reason,
    until_on: addDays(today, until),
    created_at: new Date(Date.now() + set * DAY),
    created_by: manager,
  }));

  await backdated(
    client,
    [
      ['grants.rating_by_hand', 'set_created_at'],
      ['grants.spend_report', 'set_created_at'],
      ['grants.spend_report', 'set_updated_at'],
      ['grants.risk', 'set_created_at'],
      ['grants.risk', 'set_updated_at'],
      ['grants.risk_review', 'set_created_at'],
    ],
    async () => {
      await bulk('grants.spend_report', reports);
      await bulk('grants.risk', risks);
      await bulk('grants.risk_review', reviews);
      await bulk('grants.rating_by_hand', byHand);
    },
  );
}
