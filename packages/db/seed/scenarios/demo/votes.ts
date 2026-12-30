// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's community votes (#119): the Harbour Community Pot, where
// people on the coast say which small projects they would fund.
//
//   2025: closed ten months ago and published. Voters shared out a budget;
//     the register has since been deleted, and the count has not.
//   Spring: ranked, closed five days ago, and waiting to be counted.
//   Autumn: open now, up to two choices each. Voters are listed by email,
//     sign up for themselves, or have a printed code. The codes from
//     HARB-URVT-E222 to HARB-URVT-E229 are for anybody trying the demo.
//   Young people's vote: still being set up, and due to open next week.
//
// Every group, person and address is invented (../../synthetic.ts).

import { createHash } from 'node:crypto';

import type { Application, Programme, Round } from '../../scenario.ts';
import { familyNames, givenNames } from '../../names.ts';
import { fictionalPostcode } from '../../synthetic.ts';
import type { PartWriter } from '../wave1/write.ts';
import { personEmail } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
/** That many days from now, on the hour: voting opens at nine and closes at five. */
const at = (days: number, hour = 9) => {
  const moment = new Date(Date.now() + days * DAY);
  moment.setUTCHours(hour, 0, 0, 0);
  return moment;
};
const day = (days: number) => at(days).toISOString().slice(0, 10);

const PROGRAMME = 'Harbour Community Pot';

const form = {
  sections: [
    {
      id: 's_idea',
      title: 'Your idea',
      fields: [
        {
          id: 'f_title',
          type: 'short_text',
          label: 'What is your project called?',
          required: true,
          maxCharacters: 120,
        },
        {
          id: 'f_summary',
          type: 'long_text',
          label: 'What would you do, and who is it for?',
          hint: 'If your project is shortlisted, we agree with you the words voters read.',
          required: true,
          maxWords: 200,
        },
      ],
    },
  ],
};

const templates = {
  accepted: {
    subject: '{{programme_title}}: your project is funded',
    body: [
      'Dear {{given_name}},',
      '',
      'The vote is in, and we are delighted to award {{organisation_name}} {{award_amount}} from {{programme_title}} ({{round_title}}). Sign in to see what happens next:',
      '{{portal_link}}',
    ].join('\n'),
  },
  waitlisted: {
    subject: '{{programme_title}}: you are on our reserve list',
    body: [
      'Dear {{given_name}},',
      '',
      'Thank you for putting {{organisation_name}} forward for {{programme_title}} ({{round_title}}). You are on our reserve list, and we will email you if that changes.',
      '',
      '{{portal_link}}',
    ].join('\n'),
  },
  declined: {
    subject: '{{programme_title}}: how the vote went',
    body: [
      'Dear {{given_name}},',
      '',
      'Thank you for putting {{organisation_name}} forward for {{programme_title}} ({{round_title}}). There was not enough support, or not enough money, to fund your project this time. We hope you will try again.',
      '',
      '{{portal_link}}',
    ].join('\n'),
  },
};

interface Idea {
  readonly who: readonly [string, string];
  readonly group: readonly [name: string, street: string, town: string];
  readonly title: string;
  readonly summary: string;
  readonly cost: number;
  /** How much support it draws in the seeded ballots, against the others. */
  readonly draw: number;
  readonly funded?: boolean;
}

const past: readonly Idea[] = [
  {
    who: ['Nell', 'Garrity'],
    group: ['Coldwell Sea Swimmers', 'Harbour Bank', 'Coldwell Staithes'],
    title: 'A changing hut on the slipway',
    summary: 'A wooden hut with a bench and hooks, so people can swim all year without freezing.',
    cost: 4_800_00,
    draw: 9,
    funded: true,
  },
  {
    who: ['Idris', 'Boateng'],
    group: ['Brantmoor Bike Kitchen', '4 Station Road', 'Brantmoor'],
    title: 'Bikes for school runs',
    summary:
      'Mend forty donated bikes with teenagers and lend them to families for the school run.',
    cost: 3_900_00,
    draw: 8,
    funded: true,
  },
  {
    who: ['Moira', 'Tait'],
    group: ['Kettlewick Lunch Club', 'Village Hall, Chapel Lane', 'Kettlewick'],
    title: 'Sunday lunch, once a month',
    summary:
      'A free cooked lunch for anybody who would otherwise eat alone, with lifts there and back.',
    cost: 2_600_00,
    draw: 7,
    funded: true,
  },
  {
    who: ['Jonah', 'Pike'],
    group: ['Low Fellgate Players', 'Community Centre, Fell Road', 'Low Fellgate'],
    title: 'A play about the storm of 1953',
    summary: 'Residents write and perform a play from their families’ memories of the flood.',
    cost: 5_200_00,
    draw: 5,
  },
  {
    who: ['Rosa', 'Delgado'],
    group: ['Edderby Growers', 'Welfare Field', 'Edderby Colliery'],
    title: 'Raised beds by the surgery',
    summary: 'Twelve raised beds at wheelchair height, planted and looked after by patients.',
    cost: 3_100_00,
    draw: 4,
    funded: true,
  },
];

const spring: readonly Idea[] = [
  {
    who: ['Hamish', 'Orr'],
    group: ['Coldwell Rowing Club', 'Boat Shed, North Quay', 'Coldwell Staithes'],
    title: 'A skiff anybody can row',
    summary: 'A second-hand coastal skiff with places kept for people who have never rowed.',
    cost: 5_500_00,
    draw: 6,
  },
  {
    who: ['Padma', 'Iyer'],
    group: ['Hollinsea Repair Café', 'Library, Market Square', 'Hollinsea'],
    title: 'Repair café, every Saturday',
    summary: 'Tools and parts so volunteers can mend lamps, toasters and trousers for nothing.',
    cost: 2_200_00,
    draw: 9,
  },
  {
    who: ['Gareth', 'Lunn'],
    group: ['Brantmoor Brass', 'Band Room, Mill Lane', 'Brantmoor'],
    title: 'Instruments for the junior band',
    summary: 'Eight cornets and two horns, so nobody waits a year to start.',
    cost: 4_100_00,
    draw: 7,
  },
  {
    who: ['Yusuf', 'Karim'],
    group: ['Low Fellgate Football', 'Playing Field, Fell Road', 'Low Fellgate'],
    title: 'Walking football',
    summary: 'A weekly session for over-fifties, with a coach and a cup of tea.',
    cost: 1_800_00,
    draw: 8,
  },
];

const autumn: readonly Idea[] = [
  {
    who: ['Freya', 'Holt'],
    group: ['Hollinsea Night Shelter Friends', '9 Quayside', 'Hollinsea'],
    title: 'Hot breakfasts on the quay',
    summary:
      'A breakfast stall, five mornings a week through the winter, for anybody who is sleeping rough or short of money.',
    cost: 4_500_00,
    draw: 9,
  },
  {
    who: ['Anwar', 'Sadiq'],
    group: ['Coldwell Lifeboat Youth', 'The Lifeboat Room, Harbour Bank', 'Coldwell Staithes'],
    title: 'Cold water safety for every Year 6',
    summary:
      'Volunteers from the lifeboat teach every ten-year-old on the coast how to float, call for help and get out.',
    cost: 3_200_00,
    draw: 8,
  },
  {
    who: ['Bridie', 'Cope'],
    group: ['Kettlewick Library Volunteers', 'The Reading Room, Chapel Lane', 'Kettlewick'],
    title: 'A library that comes to you',
    summary:
      'A van with books, large print and audiobooks, calling at the six villages that have lost their library.',
    cost: 6_000_00,
    draw: 7,
  },
  {
    who: ['Tomasz', 'Wolny'],
    group: ['Brantmoor Skate Collective', 'Station Yard', 'Brantmoor'],
    title: 'Lights for the skate park',
    summary: 'Solar lights on a timer, so the park is safe to use after four o’clock in winter.',
    cost: 5_400_00,
    draw: 5,
  },
  {
    who: ['Celia', 'Marsh'],
    group: ['Edderby Women’s Shed', 'Unit 3, Pit Lane', 'Edderby Colliery'],
    title: 'Learn to weld',
    summary: 'Evening classes in welding and joinery for women who have never held the tools.',
    cost: 3_800_00,
    draw: 6,
  },
];

let postcode = 14_000;

const round = (title: string, closes: number, ideas: readonly Idea[], decided: boolean): Round => ({
  title,
  opensAt: `${day(closes - 40)}T09:00`,
  closesAt: `${day(closes)}T17:00`,
  timezone: 'Europe/London',
  budgetMinor: 15_000_00,
  awardMinMinor: 500_00,
  awardMaxMinor: 6_000_00,
  latePolicy: 'refuse',
  stages: [{ name: 'Ideas' }, { name: 'On the ballot' }],
  form,
  applications: ideas.map((idea, index): Application => {
    const [name, addressLine1, town] = idea.group;
    postcode += 29;
    return {
      applicant: idea.who,
      organisation: {
        name,
        legalForm: 'unincorporated_group',
        addressLine1,
        town,
        postcode: fictionalPostcode(postcode),
      },
      answers: { f_title: idea.title, f_summary: idea.summary },
      startedAt: `${day(closes - 20)}T19:10`,
      submittedAt: `${day(closes - 6 + index)}T20:40`,
      stage: 'On the ballot',
      ...(!decided
        ? {}
        : {
            decision:
              idea.funded === true
                ? ({ outcome: 'accepted', amountMinor: idea.cost, released: true } as const)
                : ({ outcome: 'declined', released: true } as const),
          }),
    };
  }),
});

export const harbourPot: Programme = {
  title: PROGRAMME,
  summary: 'Up to £6,000 for small projects on the coast, chosen with a vote of the people here.',
  description:
    'Groups send us an idea, we check it can be done and paid for, and everybody on the coast can vote for the ones they would fund. Our trustees make each award after the vote.',
  status: 'closed',
  templates,
  rounds: [
    round('2025', -350, past, true),
    round('Spring', -40, spring, false),
    round('Autumn', -21, autumn, false),
  ],
};

/** The same numbers each time, so two seedings of the demo look alike. */
function drawer(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

/** Options in the order one voter likes them, the popular ones more often first. */
function liked(options: readonly { id: string; draw: number }[], next: () => number): string[] {
  return options
    .map(({ id, draw }) => ({ id, rank: Math.pow(next(), 1 / draw) }))
    .sort((a, b) => b.rank - a.rank)
    .map(({ id }) => id);
}

interface Plan {
  readonly round: string;
  readonly ideas: readonly Idea[];
  readonly title: string;
  readonly introduction: string;
  readonly eligibility?: string;
  readonly kind: 'one' | 'several' | 'ranked' | 'budget';
  readonly most?: number;
  readonly budget?: number;
  readonly opens: number;
  readonly closes: number;
  readonly status: 'draft' | 'set' | 'published';
  readonly listed: number;
  readonly signedUp: number;
  readonly codes: number;
  readonly ballots: number;
  readonly note?: string;
}

const plans: readonly Plan[] = [
  {
    round: '2025',
    ideas: past,
    title: 'Harbour Community Pot 2025',
    introduction: 'We had £15,000 for small projects on the coast, and you shared it out.',
    kind: 'budget',
    budget: 15_000_00,
    opens: -330,
    closes: -310,
    status: 'published',
    // The register went 180 days after voting closed.
    listed: 0,
    signedUp: 0,
    codes: 0,
    ballots: 187,
    note: 'Thank you to everybody who voted. All four projects have started, and the hut opens in the spring.',
  },
  {
    round: 'Spring',
    ideas: spring,
    title: 'Harbour Community Pot, spring',
    introduction:
      'Four projects, and money for two or three of them. Put your favourites in order.',
    eligibility: 'I live in Hollinsea or one of the villages around it, and I am 14 or over.',
    kind: 'ranked',
    most: 3,
    opens: -26,
    closes: -5,
    status: 'set',
    listed: 60,
    signedUp: 210,
    codes: 150,
    ballots: 238,
  },
  {
    round: 'Autumn',
    ideas: autumn,
    title: 'Harbour Community Pot, autumn',
    introduction:
      'We have £15,000 for small projects on the coast this winter. Tell us which you would fund. Our trustees see the count before they decide.',
    eligibility: 'I live in Hollinsea or one of the villages around it, and I am 14 or over.',
    kind: 'several',
    most: 2,
    opens: -9,
    closes: 12,
    status: 'set',
    listed: 75,
    signedUp: 130,
    codes: 100,
    ballots: 121,
  },
  {
    round: 'Autumn',
    ideas: autumn.slice(0, 3),
    title: 'Young people’s vote',
    introduction: 'One vote each for pupils at the three secondary schools.',
    kind: 'one',
    opens: 5,
    closes: 19,
    status: 'draft',
    listed: 0,
    signedUp: 0,
    codes: 0,
    ballots: 0,
  },
];

const CODES_TO_TRY = Array.from({ length: 8 }, (_, index) => `HARBURVTE22${String(index + 2)}`);

const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest();

/** What the count works out, as countBallots does in the grants contracts. */
function tally(options: readonly string[], ballots: readonly (readonly string[])[]) {
  const votes = options.map((id) => ballots.filter((ballot) => ballot.includes(id)).length);
  return options
    .map((optionId, index) => {
      const score = votes[index] ?? 0;
      return {
        optionId,
        votes: score,
        score,
        place: 1 + votes.filter((other) => other > score).length,
        tied: votes.filter((other) => other === score).length > 1,
      };
    })
    .sort((a, b) => a.place - b.place);
}

/** What one ballot names, as this way of voting allows. */
function ballotOf(plan: Plan, order: readonly string[], costs: ReadonlyMap<string, number>) {
  if (plan.kind === 'ranked') return order.slice(0, plan.most);
  if (plan.kind !== 'budget') return order.slice(0, plan.most ?? 1).sort();
  let left = plan.budget ?? 0;
  return order
    .filter((id) => {
      const cost = costs.get(id) ?? 0;
      if (cost > left) return false;
      left -= cost;
      return true;
    })
    .sort();
}

export async function writeVotes(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const next = drawer(1953);
  await backdated(
    client,
    [
      ['grants.vote', 'start_vote_as_draft'],
      ['grants.vote', 'set_created_at'],
      ['grants.vote_option', 'keep_vote_option'],
      ['grants.vote_voter', 'keep_vote_voter'],
      ['grants.vote_voter', 'set_created_at'],
    ],
    async () => {
      for (const plan of plans) {
        const { rows } = await client.query<{ id: string; round_id: string; title: string }>(
          `SELECT a.id, a.round_id, a.answers ->> 'f_title' AS title
             FROM grants.application a
             JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
             JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
            WHERE a.tenant_id = $1 AND p.title = $2 AND r.title = $3`,
          [tenantId, PROGRAMME, plan.round],
        );
        const roundId = rows[0]?.round_id;
        if (roundId === undefined)
          throw new Error(`The demo has no round ${plan.round} to vote on.`);
        const vote = await insert('grants.vote', {
          tenant_id: tenantId,
          round_id: roundId,
          title: plan.title,
          introduction: plan.introduction,
          eligibility: plan.eligibility ?? '',
          kind: plan.kind,
          max_choices: plan.most ?? null,
          budget_minor: plan.budget ?? null,
          opens_at: at(plan.opens),
          closes_at: at(plan.closes, 17),
          timezone: 'Europe/London',
          sign_up: plan.eligibility !== undefined,
          keep_voters_days: 180,
          status: plan.status,
          outcome_note: plan.note ?? '',
          created_at: at(plan.opens - 14),
          created_by: manager,
          updated_by: manager,
        });
        const options: { id: string; draw: number }[] = [];
        const costs = new Map<string, number>();
        for (const [index, idea] of plan.ideas.entries()) {
          const id = await insert('grants.vote_option', {
            tenant_id: tenantId,
            vote_id: vote,
            application_id: rows.find(({ title }) => title === idea.title)?.id,
            position: index + 1,
            title: idea.title,
            summary: idea.summary,
            cost_minor: plan.kind === 'budget' ? idea.cost : null,
            // One applicant has yet to agree the words in the vote still being set up.
            agreed: plan.status !== 'draft' || index < 2,
            goes_forward: plan.status === 'published' ? idea.funded === true : null,
            created_by: manager,
            updated_by: manager,
          });
          options.push({ id, draw: idea.draw });
          costs.set(id, idea.cost);
        }

        const voter = (route: string, values: Readonly<Record<string, unknown>>) =>
          insert('grants.vote_voter', {
            tenant_id: tenantId,
            vote_id: vote,
            route,
            created_by: route === 'sign_up' ? null : manager,
            ...values,
          });
        const voters: string[] = [];
        const people = plan.listed + plan.signedUp;
        for (let index = 0; index < people; index += 1) {
          const listed = index < plan.listed;
          const name = [
            givenNames[index % givenNames.length] ?? '',
            familyNames[(index * 7 + Math.floor(index / givenNames.length)) % familyNames.length] ??
              '',
          ] as const;
          const email = personEmail(tenant, `v${String(index)}`, name);
          // The last few people listed for the open vote are still to be sent their link.
          const waiting = plan.closes > 0 && listed && index >= plan.listed - 6;
          voters.push(
            await voter(listed ? 'list' : 'sign_up', {
              email,
              email_key: email,
              name: listed ? name.join(' ') : '',
              key_hash: waiting ? null : hash(`${vote}:${email}`),
              link_state: waiting ? 'none' : 'sent',
              links_sent: waiting ? 0 : 1,
              link_sent_at: waiting ? null : at(plan.opens),
              created_at: at(listed ? plan.opens - 3 : plan.opens + (index % 5)),
            }),
          );
        }
        const live = plan.closes > 0;
        for (let index = 0; index < plan.codes; index += 1) {
          const id = await voter('code', {
            batch: index % 2 === 0 ? 'Harbour Day stall' : 'Hollinsea library',
            key_hash: hash((live ? CODES_TO_TRY[index] : undefined) ?? `${vote}:${String(index)}`),
            created_at: at(plan.opens - 3),
          });
          // The codes to try the demo with are never among those that have voted.
          if (!live || index >= CODES_TO_TRY.length) voters.push(id);
        }

        const ballots = Array.from({ length: plan.ballots }, () =>
          ballotOf(plan, liked(options, next), costs),
        );
        if (ballots.length === 0) continue;
        const marked = voters
          .map((id) => ({ id, rank: next() }))
          .sort((a, b) => a.rank - b.rank)
          .slice(0, ballots.length);
        await client.query(
          `INSERT INTO grants.vote_mark (tenant_id, vote_id, voter_id)
           SELECT $1, $2, v FROM unnest($3::uuid[]) AS v`,
          [tenantId, vote, marked.map(({ id }) => id)],
        );
        await client.query(
          `INSERT INTO grants.vote_ballot (tenant_id, vote_id, choices)
           SELECT $1, $2, ARRAY(SELECT jsonb_array_elements_text(b)::uuid)
             FROM jsonb_array_elements($3::jsonb) AS b`,
          [tenantId, vote, JSON.stringify(ballots)],
        );
        const votingDays = Math.min(0, plan.closes) - plan.opens;
        const perDay = new Map<string, number>();
        for (let index = 0; index < ballots.length; index += 1) {
          // Busy at the start, quiet in the middle, and a rush at the end.
          const spot = next();
          const along =
            index % 3 === 0 ? spot * spot * 0.4 : index % 3 === 1 ? spot : 1 - spot * 0.2;
          const when = day(plan.opens + Math.min(votingDays - 0.1, along * votingDays));
          perDay.set(when, (perDay.get(when) ?? 0) + 1);
        }
        for (const [on, count] of perDay) {
          await insert('grants.vote_day', {
            tenant_id: tenantId,
            vote_id: vote,
            day: on,
            ballots: count,
          });
        }
        await client.query(
          // nosemgrep: tps-audit-insert-only-in-writer -- the demo's ballots each need the event that grants.cast_vote() writes, so that its counts agree
          `INSERT INTO app.audit_event
             (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
           SELECT $1, gen_random_uuid(), 'system', 'grants.vote.ballot_cast', 'grants.vote', $2, '{}'
             FROM generate_series(1, $3::int)`,
          [tenantId, vote, ballots.length],
        );
        if (plan.status !== 'published') continue;
        const lines = ballots.map((choices) => choices.join(',')).sort();
        await insert('grants.vote_count', {
          tenant_id: tenantId,
          vote_id: vote,
          number: 1,
          voters: 412,
          marks: ballots.length,
          ballots: ballots.length,
          audited: ballots.length,
          results: JSON.stringify(
            tally(
              options.map(({ id }) => id),
              ballots,
            ),
          ),
          digest: hash([vote, ...lines].join('\n')),
          counted_by: manager,
          counted_at: at(plan.closes + 1),
        });
      }
    },
  );
}

/** Each winner still waiting to agree what it may do with its site, so not yet paid. */
const NOT_YET = 'Edderby Growers';

/** Last year's winners were each paid in one go, five weeks after the vote was announced. */
export async function writePotPayments(writer: PartWriter): Promise<void> {
  const { client, tenantId } = writer;
  await client.query(
    `INSERT INTO grants.payment
       (tenant_id, application_id, due_on, amount_minor, basis, paid_on, position, created_at,
        created_by)
     SELECT d.tenant_id, d.application_id, d.released_at::date + 35, d.amount_minor, 'liability',
            d.released_at::date + 33, 1, d.released_at, d.recorded_by
       FROM grants.decision d
       JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
       JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
       JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
       JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
      WHERE d.tenant_id = $1 AND p.title = $2 AND d.outcome = 'accepted'
        AND d.released_at IS NOT NULL AND o.name <> $3`,
    [tenantId, PROGRAMME, NOT_YET],
  );
}
