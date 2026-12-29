// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Two and a half years of the funder keeping in touch, beyond its grants:
// calls, meetings, emails and notes with some sixty organisations, more than
// half of which never applied, a few of which have gone quiet; who is a
// trustee, partner or member of what; and two segments that ask who has been
// left alone. The dashboard "Beyond our grants" (reports.ts) reads them.

import { steadyId } from '../../scenario.ts';
import { generator } from '../../volume.ts';
import type { PartWriter } from '../wave1/write.ts';

const DAY = 86_400_000;
const SEED = 35;

type Kind = 'call' | 'meeting' | 'email' | 'note';
/** One thing that happened, in a few ways it could be written down. */
type Moment = readonly [kind: Kind, ...summaries: readonly [string, ...string[]]];

/** How it goes with a group that has never applied, one of these from the start. */
const NEW_TO_US: readonly (readonly Moment[])[] = [
  [
    [
      'email',
      'They found us through the council’s newsletter and asked what we fund. Sent the short guide.',
      'Wrote to introduce ourselves after their chair spoke at the volunteers’ breakfast.',
      'Asked whether a group with no paid staff can apply. Told them most of ours have none.',
    ],
    [
      'call',
      'Half an hour with the secretary. They have never asked a funder for anything and are not sure they count as a charity.',
      'Rang to talk through what they do. Forty regulars, one borrowed hall, no reserves to speak of.',
      'Good first call. They need a kitchen more than a project, so nothing of ours fits yet.',
    ],
    [
      'meeting',
      'Went along on a Thursday evening. Busy, warm and well run. The roof is the worry.',
      'Met three of the committee at their place. They would like help with accounts before money.',
      'Tea with the founder, who wants to step back next year. No plan for who follows.',
    ],
    [
      'note',
      'Suggested the community accountants’ free clinic. They will tell us how it goes.',
      'Worth a visit when the next round opens. They know the families we never reach.',
      'Passed their details to the council’s buildings officer, with their agreement.',
    ],
    [
      'email',
      'They have a constitution now, and a bank account with two signatories. Sent our congratulations.',
      'Checking in after the summer. They ran the holiday club on donations alone.',
      'Sent the date of the next open morning. Two of them are coming.',
    ],
    [
      'call',
      'They are not ready to apply and said so, which was good to hear. We will talk again in the spring.',
      'New treasurer. Went over what we would want to see in the accounts.',
      'They have started sharing the hall with the parents’ group, which halves the rent.',
    ],
  ],
  [
    [
      'meeting',
      'Met at the voluntary sector fair. They run on goodwill and one very good spreadsheet.',
      'Sat next to their coordinator at the health partnership. They see the same people our grantees do.',
      'They came to our open morning and stayed an hour after it.',
    ],
    [
      'email',
      'Put them in touch with two groups nearby doing similar work.',
      'They sent their annual report. Numbers are up by a third on last year.',
      'Asked for their view on what we should fund next. A long and useful answer.',
    ],
    [
      'call',
      'They would rather share a worker with a neighbour than hire their own. Said we would look at that kindly.',
      'Rang about the flooding. They opened as a rest centre for two nights and are fine.',
      'Asked how they were after the hall closed. They have moved to the chapel for now.',
    ],
    [
      'note',
      'They turned down a grant from another funder because of the reporting. Worth remembering.',
      'Three different grantees have now mentioned them. We should know them better.',
    ],
    [
      'meeting',
      'Their volunteers’ evening. Met the whole committee, and their landlord.',
      'Joined their walk along the front. Sixty people, and half were there for the first time.',
      'Visited with Hannah. They want to grow slowly and we agree with them.',
    ],
  ],
];

/** How it goes with a group we have funded, between its reports. */
const FUNDED: readonly (readonly Moment[])[] = [
  [
    [
      'call',
      'Rang to say thank you for the photographs. They would like to tell the story of the year at our trustees’ day.',
      'Checking in, nothing to chase. The new minibus is out four days a week.',
      'They lost their main room for a month and kept going in the library.',
    ],
    [
      'meeting',
      'Lunch at the centre. Talked about what they do when our grant ends, not about the grant.',
      'Met their new manager. Second in two years, and the trustees know it is a worry.',
      'Went to their annual meeting. Accounts passed, two new trustees, good questions from the floor.',
    ],
    [
      'email',
      'Sent the details of a larger funder who might suit the next stage.',
      'They are hosting two newer groups on Mondays. Asked if we would mind. We would not.',
      'Asked us to speak to their members about applying. Said yes.',
    ],
    [
      'note',
      'Ask about their reserves when we next speak. The chair changed the subject twice.',
      'Their safeguarding lead is happy to help newer groups with a first policy.',
      'They have become the place other groups ring first. That is worth more than the project.',
    ],
    [
      'call',
      'They heard about a gap in the bus service and have asked the council. Wanted us to know.',
      'The founder is unwell. Agreed to leave them be until the new year.',
      'Offered to look over a bid to another funder. Read it the same week.',
    ],
  ],
];

/** What passes between the funder and a group whose grant is running. */
const RUNNING: readonly Moment[] = [
  [
    'call',
    'Quarterly catch-up. The volunteers’ rota is full until the spring.',
    'Rang to see how it is going. Fewer people than they hoped on Mondays, more on Saturdays.',
    'They asked whether they can move a little money from travel to food. Told them how to ask.',
    'Caught the coordinator between sessions. All well, and the new lead has settled in.',
    'Talked through what the next report asks for. They keep a tally on the door, which will do nicely.',
  ],
  [
    'email',
    'They sent photographs from the open day, with everybody’s permission to use them.',
    'Sent the dates for our next grantees’ morning. Two places booked.',
    'They have a new treasurer. Asked them to update their contacts on the portal.',
    'Thanked them for the leaflet. Our name is spelt right this time.',
  ],
  [
    'meeting',
    'Visited for the afternoon. Saw a full session and spoke to four of the people who come.',
    'Met the chair and the project lead at our office. They are thinking about what comes after the grant.',
    'Dropped in on the way back from another visit. Smaller than I pictured, and better.',
  ],
];

/** What is said to a group that was turned down, once it has heard. */
const TURNED_DOWN: readonly Moment[] = [
  [
    'call',
    'Went over the feedback together. They took it well and will come back with a smaller project.',
    'They wanted to know what would have made the difference. Said the budget, and showed them where.',
    'A disappointed call, fairly put. Suggested they talk to us before they start the next one.',
  ],
  [
    'email',
    'They asked whether they can apply again. They can, from the next round.',
    'Sent two other funders who may suit them better.',
  ],
];

/**
 * How long since the last word with groups whose grants are running: from,
 * and over, how many days. One group in thirteen has never been spoken to.
 */
const LAST_SPOKEN = [
  [2, 80],
  [5, 80],
  [100, 70],
  [3, 80],
  [2, 85],
  [195, 150],
  [10, 75],
  [380, 200],
  [4, 80],
  [105, 70],
  [2, 80],
  [15, 70],
  null,
] as const;

/** A weekend, Christmas Day, Boxing Day or New Year's Day: nobody rings a grantee then. */
const shut = (day: Date) =>
  [0, 6].includes(day.getUTCDay()) ||
  ['12-25', '12-26', '01-01'].includes(day.toISOString().slice(5, 10));

/** Who belongs to what: each kind, how many, and whether it starts from a person. */
const LINKS = [
  ['trustee', 16, 'person'],
  ['partner', 12, 'organisation'],
  ['network_member', 9, 'organisation'],
  ['staff_member', 4, 'person'],
  ['parent_organisation', 2, 'organisation'],
] as const;

export async function writeContacts(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const random = generator(SEED);
  const below = (limit: number) => Math.floor(random() * limit);
  const pick = <T>(list: readonly T[]): T => {
    const found = list[below(list.length)];
    if (found === undefined) throw new Error('The demo has nothing to pick from.');
    return found;
  };
  const staff = [
    writer.member('programme_manager'),
    writer.member('programme_manager'),
    writer.member('due_diligence_officer'),
  ];

  // By name, so the same groups are picked each time. A record held twice is left out.
  const { rows: groups } = await client.query<{ id: string; name: string; funded: boolean }>(
    `SELECT o.id, o.name, bool_or(d.id IS NOT NULL) AS funded
       FROM party.organisation o
       JOIN party.party y ON y.tenant_id = o.tenant_id AND y.id = o.id
       LEFT JOIN grants.application a ON a.tenant_id = o.tenant_id AND a.organisation_id = o.id
       LEFT JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
            AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
      WHERE o.tenant_id = $1 AND y.status = 'active' AND o.name NOT LIKE '%Ltd'
        AND (a.id IS NULL OR d.id IS NOT NULL)
        AND (SELECT count(*) FROM party.organisation s
              WHERE s.tenant_id = o.tenant_id AND s.name IN (o.name, 'The ' || o.name)) = 1
        AND NOT EXISTS (SELECT FROM crm.interaction i
                         WHERE i.tenant_id = o.tenant_id AND i.party_id = o.id
                           AND i.source_module = 'crm')
      GROUP BY o.id, o.name
      ORDER BY md5(o.name), o.id`,
    [tenantId],
  );
  const strangers = groups.filter(({ funded }) => !funded).slice(0, 38);
  const known = groups.filter(({ funded }) => funded).slice(0, 26);
  const chosen = [
    ...strangers.map((group) => ({ ...group, moments: NEW_TO_US })),
    ...known.map((group) => ({ ...group, moments: FUNDED })),
  ];

  let nth = 0;
  /** One moment, that many days ago, in office hours on a working day. */
  const tell = async (id: string, days: number, [kind, ...summaries]: Moment) => {
    nth += 1;
    const at = new Date(Date.now() - days * DAY);
    while (shut(at)) at.setUTCDate(at.getUTCDate() - 1);
    at.setUTCHours(9 + ((nth * 3) % 7), (nth * 17) % 60, 0, 0);
    await insert('crm.interaction', {
      tenant_id: tenantId,
      party_id: id,
      kind,
      occurred_at: at,
      source_module: 'crm',
      summary: pick(summaries),
      recorded_by: pick(staff),
    });
  };
  for (const [index, { id, moments }] of chosen.entries()) {
    // One in five has gone quiet, and nobody has met one in four.
    const quiet = index % 5 === 3;
    const unmet = index % 4 === 1;
    const story = pick(moments).filter(([kind]) => !unmet || kind !== 'meeting');
    let daysAgo = quiet ? 150 + below(200) : 2 + below(95);
    const told: { daysAgo: number; moment: Moment }[] = [];
    for (const moment of story.toReversed()) {
      told.push({ daysAgo, moment });
      daysAgo += 25 + below(130);
    }
    for (const { daysAgo: days, moment } of told) await tell(id, days, moment);
  }

  const manager = writer.member('programme_manager');
  const by = { created_by: manager, updated_by: manager };
  const { rows: people } = await client.query<{ id: string }>(
    `SELECT r.subject_id AS id FROM party.relationship r
       JOIN party.person p ON p.tenant_id = r.tenant_id AND p.id = r.subject_id
      WHERE r.tenant_id = $1 AND r.type = 'contact_for' AND r.ends_on IS NULL
      GROUP BY r.subject_id, p.email
      ORDER BY md5(p.email)
      LIMIT 40`,
    [tenantId],
  );
  const linked = new Set<string>();
  for (const [kind, count, from] of LINKS) {
    for (let made = 0; made < count;) {
      const source = from === 'person' ? pick(people).id : pick(chosen).id;
      const target = pick(chosen).id;
      const pair = [source, target].sort().join(' ');
      if (source === target || linked.has(pair)) continue;
      linked.add(pair);
      made += 1;
      const started = 200 + below(2_200);
      await insert('crm.relationship', {
        tenant_id: tenantId,
        kind,
        from_party_id: source,
        from_kind: from,
        to_party_id: target,
        to_kind: 'organisation',
        starts_on: new Date(Date.now() - started * DAY).toISOString().slice(0, 10),
        ...by,
      });
    }
  }

  // Most groups with a grant running have been spoken to lately, but not all.
  const { rows: running } = await client.query<{ id: string }>(
    `SELECT o.id FROM party.organisation o
       JOIN party.party y ON y.tenant_id = o.tenant_id AND y.id = o.id
       JOIN grants.application a ON a.tenant_id = o.tenant_id AND a.organisation_id = o.id
       JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
      WHERE o.tenant_id = $1 AND y.status = 'active'
        AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
        AND NOT EXISTS (SELECT FROM grants.closeout c
                         WHERE c.tenant_id = a.tenant_id AND c.application_id = a.id)
        AND NOT EXISTS (SELECT FROM grants.agreement g
                         WHERE g.tenant_id = a.tenant_id AND g.application_id = a.id
                           AND g.state <> 'accepted')
        AND NOT EXISTS (SELECT FROM crm.interaction i
                         WHERE i.tenant_id = o.tenant_id AND i.party_id = o.id
                           AND i.source_module = 'crm')
      GROUP BY o.id, o.name
      ORDER BY md5(o.name), o.id`,
    [tenantId],
  );
  for (const [index, { id }] of running.entries()) {
    const last = LAST_SPOKEN[index % LAST_SPOKEN.length] ?? null;
    if (last === null) continue;
    const [from, over] = last;
    const daysAgo = from + below(over);
    const first = below(RUNNING.length);
    for (const [back, moment] of [
      RUNNING[first],
      RUNNING[(first + 1) % RUNNING.length],
    ].entries()) {
      if (moment !== undefined && (back === 0 || index % 2 === 0)) {
        await tell(id, daysAgo + back * (40 + below(120)), moment);
      }
    }
  }

  // Some of those turned down in the last year and a half got in touch about it.
  const { rows: turnedDown } = await client.query<{ id: string; days: number }>(
    `SELECT o.id, min(current_date - d.released_at::date)::int AS days
       FROM party.organisation o
       JOIN party.party y ON y.tenant_id = o.tenant_id AND y.id = o.id
       JOIN grants.application a ON a.tenant_id = o.tenant_id AND a.organisation_id = o.id
       JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
      WHERE o.tenant_id = $1 AND y.status = 'active' AND d.outcome = 'declined'
        AND NOT EXISTS (SELECT FROM crm.interaction i
                         WHERE i.tenant_id = o.tenant_id AND i.party_id = o.id
                           AND i.source_module = 'crm')
      GROUP BY o.id, o.name
     HAVING min(current_date - d.released_at::date) BETWEEN 15 AND 550
      ORDER BY md5(o.name), o.id
      LIMIT 40`,
    [tenantId],
  );
  for (const { id, days } of turnedDown) {
    await tell(id, days - 5 - below(8), pick(TURNED_DOWN));
  }

  const fourMonthsAgo = new Date(Date.now() - 122 * DAY).toISOString().slice(0, 10);
  const organisation = { field: 'kind', operator: 'eq', value: 'organisation' };
  const met = { field: 'interaction_kind', operator: 'has', value: 'meeting' };
  const rang = { field: 'interaction_kind', operator: 'has', value: 'call' };
  await insert('crm.segment', {
    id: steadyId('segment', 'No contact for four months'),
    tenant_id: tenantId,
    name: 'No contact for four months',
    description:
      'Organisations we have met, where nothing has happened for four months: no call, meeting, email, application or decision.',
    definition: {
      '1c0e5a72-6f3b-4d18-9a24-b7c1d2e3f405': organisation,
      '2d1f6b83-704c-4e29-8b35-c8d2e3f40516': met,
      '3e207c94-815d-4f3a-9c46-d9e3f4051627': {
        field: 'last_interaction',
        operator: 'before',
        value: fourMonthsAgo,
      },
    },
    ...by,
  });
  await insert('crm.segment', {
    id: steadyId('segment', 'Talked to, never met'),
    tenant_id: tenantId,
    name: 'Talked to, never met',
    description: 'Organisations we have spoken to on the phone and never sat down with.',
    definition: {
      '4f318da5-926e-404b-8d57-eaf405162738': organisation,
      '50429eb6-a37f-415c-9e68-fb0516273849': rang,
      '6153afc7-b480-426d-8f79-0c162738495a': { ...met, operator: 'lacks' },
    },
    ...by,
  });
}
