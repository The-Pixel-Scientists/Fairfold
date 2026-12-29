// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Why the demo funder said no, and what it told people (ADR 0115). It has
// given reasons in every round of the Neighbourhood Fund, so they add up to
// something, and it has put two reasons of its own on the list. The smaller
// programmes' feedback is about the application it answers. The decisions
// still to be released have theirs ready, so somebody can read it before it
// goes.
//
// A released decision's feedback never changes, and neither does this: the
// rows are written past the trigger that says so, as if each had been
// written before its decision went out.

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const reason = (key: string, label: string, about: string) => ({ key, label, about, used: true });

/** The funder's list: what ships, which a test in apps/api checks, and two of its own before the last. */
export const demoDecisionReasons = [
  reason('not_eligible', 'Not eligible', 'It did not meet the rules for this programme.'),
  reason('outside_aims', 'Outside our aims', 'Eligible, but not what this programme is for.'),
  reason(
    'others_stronger',
    'Other applications were stronger',
    'A good application in a full round.',
  ),
  reason('money_ran_out', 'Not enough money in this round', 'We would have funded it with more.'),
  reason('need_unclear', 'The need was not clear', 'It did not show who needs this, or why.'),
  reason('plan_unclear', 'The plan was not clear', 'We could not tell what would be done, or how.'),
  reason(
    'budget_unclear',
    'The budget was not clear',
    'The costs did not add up, or were not explained.',
  ),
  reason(
    'organisation',
    'Concerns about the organisation',
    'Its finances, governance or policies.',
  ),
  reason('funded_lately', 'Funded by us lately', 'We gave them a grant in the last twelve months.'),
  reason('other_fund', 'Better suited to another fund', 'Say which in the feedback.'),
  reason('other', 'Something else', 'Say what in the notes on the application.'),
];

type Key = (typeof demoDecisionReasons)[number]['key'];

/** Feedback written for one application, by its programme and who applied. */
const written: readonly (readonly [
  programme: string,
  organisation: string,
  reasons: readonly Key[],
  feedback: string,
])[] = [
  [
    'Digital Inclusion Fund',
    'Brantmoor Digital Den',
    [],
    'The panel was impressed that your young volunteers do most of the refurbishing, and that ' +
      'every laptop goes out with lessons and someone to call.\n\n' +
      'One thing to think about: they would like to hear in your reports how many people are ' +
      'still online three months after they get a laptop.',
  ],
  [
    'Digital Inclusion Fund',
    'Coldwell Staithes Gaming Collective',
    ['need_unclear', 'budget_unclear'],
    'Thank you for applying. The panel liked the idea of teams from different villages playing ' +
      'each other.\n\n' +
      'Two things held it back. They wanted more evidence that young people would come, such as ' +
      'numbers from a taster session or a letter from the youth club. They also felt that too ' +
      'much of the budget was for equipment in your own premises, and too little for coaching.\n\n' +
      'You are welcome to apply again.',
  ],
  [
    'Digital Inclusion Fund',
    'Edderby Colliery Learning Partnership',
    [],
    'The panel thought this was one of the strongest applications in the round. They liked that ' +
      'past learners helped to plan the timetable, and that Hollinsea College has promised places ' +
      'to people who finish.',
  ],
  [
    'Digital Inclusion Fund',
    'Low Fellgate Allotment Society',
    ['money_ran_out', 'other_fund'],
    'The panel liked your plot holders working with pupils, and has put you on the waiting list. ' +
      'If another project does not go ahead, we will be in touch.\n\n' +
      'They thought the link to getting people online could be stronger. The Neighbourhood Fund ' +
      'may suit the growing side of the project better, and you can apply to it while you wait.',
  ],
  [
    'Coast Code Prize',
    'Brantmoor Youth Hub',
    ['others_stronger'],
    'The judges loved how plainly Bus Buddy tells people whether there is room for a wheelchair ' +
      'or a pram. It came a close second. They suggest you talk to the bus company about using ' +
      'its live times.',
  ],
  [
    'Coast Code Prize',
    'Kettlewick Library Friends',
    ['others_stronger'],
    'The stories from older residents were the judges’ favourite part. They wanted to see how ' +
      'people would find the map, and who will add to it after the first year.',
  ],
  [
    'Coast Code Prize',
    'Edderby Colliery Robotics Club',
    ['plan_unclear'],
    'A great idea, and the judges hope you keep building it. The robot could not yet find litter ' +
      'on wet sand, so they were not sure it would be ready for the beach next summer.',
  ],
  [
    'Coast Code Prize',
    'Low Fellgate Coding Club',
    ['outside_aims'],
    'The prize is for things that help the whole town, and this quiz was made for your own ' +
      'club. We would be glad to see another idea from you next year.',
  ],
  [
    'Net Zero Coast Challenge',
    'Brantmoor Allotment Society',
    ['others_stronger'],
    'Sharing one van between the allotments, the food bank and the traders is a clever answer. ' +
      'The judges wanted to know who would insure it and look after the bookings.',
  ],
  [
    'Net Zero Coast Challenge',
    'Hollinsea Repair Café',
    ['others_stronger'],
    'The judges scored this highly, and it only just missed out. They liked the e-bike workshop ' +
      'most of all. An estimate of what is kept out of landfill would have helped.',
  ],
  [
    'Net Zero Coast Challenge',
    'Kettlewick Village Hall',
    ['plan_unclear', 'budget_unclear'],
    'A sound project. The judges could not tell whether the shop next door had agreed to buy the ' +
      'spare power, and the costs rested on one quote.',
  ],
  [
    'Net Zero Coast Challenge',
    'Low Fellgate Warm Homes Group',
    ['others_stronger'],
    'Going street by street makes sense to the judges, and so does starting with the coldest ' +
      'homes. They wanted to see how you will know that bills have come down.',
  ],
  [
    'Net Zero Coast Challenge',
    'Batey Electrics',
    ['not_eligible'],
    'The challenge cannot pay for work that a business would normally sell. If you partner with ' +
      'a community group, that group could enter next year.',
  ],
  [
    'Net Zero Coast Challenge',
    'Edderby Colliery Youth Forum',
    ['plan_unclear'],
    'Thank you for entering. The judges wanted more on what the posters would change and how you ' +
      'would measure it. They thought you could run a very good project with one school to start.',
  ],
];

/** The fellow who was turned down applied as a person. */
const writtenToPeople: readonly (readonly [
  programme: string,
  name: readonly [string, string],
  reasons: readonly Key[],
  feedback: string,
])[] = [
  [
    'Coast Fellowships',
    ['Callan', 'Frew'],
    ['outside_aims'],
    'We enjoyed this and hope you make it. A fellowship is for a year of learning, and the panel ' +
      'could not see what you would learn, or from whom. If you find someone to teach you ' +
      'recording and editing, please apply again.',
  ],
];

/**
 * What a decision in the big programme was put down to, out of each
 * hundred, and what the applicant was told. A few are told nothing beyond
 * the letter.
 */
const usual: readonly (readonly [upTo: number, reasons: readonly Key[], feedback: string])[] = [
  [
    18,
    ['others_stronger'],
    'This was a good application in a very full round. Others showed more clearly what would ' +
      'change for people because of the grant. We hope to hear from you again.',
  ],
  [28, ['others_stronger'], ''],
  [
    46,
    ['money_ran_out'],
    'The panel would have liked to fund this, and there was not enough money in the round. ' +
      'Please look at our other funds. You can copy this application across to one of them.',
  ],
  [
    58,
    ['need_unclear'],
    'The panel wanted to hear more about who needs this and how you know. Numbers from your own ' +
      'sessions, or a few words from people who come, would make it much stronger.',
  ],
  [
    68,
    ['plan_unclear'],
    'We could not tell what would happen month by month, or who would run it. A short timetable ' +
      'with names beside it is enough.',
  ],
  [
    77,
    ['budget_unclear'],
    'The costs did not add up to what you asked for, and two were not explained. Please check ' +
      'the budget table next time, or ring us and we will go through it with you.',
  ],
  [
    82,
    ['plan_unclear', 'budget_unclear'],
    'The panel could not match the budget to the plan. Say what each cost pays for, and when.',
  ],
  [
    88,
    ['outside_aims'],
    'The Neighbourhood Fund pays for things that bring people in one place together. This work ' +
      'matters, but it is not what the fund is for.',
  ],
  [
    92,
    ['funded_lately'],
    'We gave you a grant in the last twelve months, so we put groups we had not funded first. ' +
      'You can apply to any of our funds once a year has gone by.',
  ],
  [
    95,
    ['other_fund'],
    'This would suit our Digital Inclusion Fund better, because most of it is about helping ' +
      'people to get online. Look out for its next round.',
  ],
  [98, ['not_eligible'], 'The Neighbourhood Fund cannot pay for work that has already started.'],
  [100, ['organisation'], ''],
];

/** The waiting list has two reasons only. */
const waiting = [
  [
    50,
    ['money_ran_out'],
    'You are on the waiting list. If a project we have funded does not go ahead, yours is next.',
  ],
  [100, ['others_stronger', 'money_ran_out'], ''],
] as const;

/** Run after the archive: it reads decisions, and writes about them. */
export async function writeDecisionWords(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  await insert('grants.decision_reason_setting', {
    tenant_id: tenantId,
    reasons: JSON.stringify(demoDecisionReasons),
    updated_by: writer.member('tenant_admin'),
  });

  await backdated(
    client,
    [
      ['grants.decision_feedback', 'set_created_at'],
      ['grants.decision_feedback', 'check_decision_feedback'],
    ],
    async () => {
      const say = `INSERT INTO grants.decision_feedback
          (tenant_id, decision_id, reasons, feedback, created_by, created_at, updated_by, updated_at)
        SELECT d.tenant_id, d.id, $4::text[], $5, $6, d.recorded_at, $6, d.recorded_at
          FROM grants.decision d
          JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
          JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
          JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id`;
      for (const [programme, organisation, reasons, feedback] of written) {
        // The newest, because some have applied before.
        const { rowCount } = await client.query(
          `${say}
             JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
            WHERE d.tenant_id = $1 AND p.title = $2 AND o.name = $3
            ORDER BY d.recorded_at DESC LIMIT 1`,
          [tenantId, programme, organisation, reasons, feedback, manager],
        );
        if (rowCount !== 1) throw new Error(`No decision on ${organisation} in ${programme}.`);
      }
      for (const [programme, name, reasons, feedback] of writtenToPeople) {
        const { rowCount } = await client.query(
          `${say}
             JOIN party.person pe ON pe.tenant_id = a.tenant_id AND pe.id = a.applicant_person_id
            WHERE d.tenant_id = $1 AND p.title = $2
              AND pe.given_name || ' ' || pe.family_name = $3
            ORDER BY d.recorded_at DESC LIMIT 1`,
          [tenantId, programme, name.join(' '), reasons, feedback, manager],
        );
        if (rowCount !== 1) throw new Error(`No decision on ${name.join(' ')} in ${programme}.`);
      }

      const said = [
        ...usual.map((row) => ['declined', ...row] as const),
        ...waiting.map((row) => ['waitlisted', ...row] as const),
      ];
      await client.query(
        `WITH said AS (
           SELECT s.outcome, s.up_to, s.reasons, s.feedback,
                  lag(s.up_to, 1, 0) OVER (PARTITION BY s.outcome ORDER BY s.up_to) AS over
             FROM jsonb_to_recordset($2::jsonb)
               AS s (outcome text, up_to int, reasons jsonb, feedback text)
         ), turned AS (
           SELECT d.*, row_number() OVER (PARTITION BY a.round_id, d.outcome
                                          ORDER BY hashtext(d.application_id::text), d.id) AS place,
                  count(*) OVER (PARTITION BY a.round_id, d.outcome) AS every
             FROM grants.decision d
             JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
             JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
             JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
            WHERE d.tenant_id = $1 AND d.outcome <> 'accepted'
              AND p.title = 'Neighbourhood Fund'
              AND d.released_at IS NOT NULL
         )
         INSERT INTO grants.decision_feedback
           (tenant_id, decision_id, reasons, feedback, created_by, created_at, updated_by, updated_at)
         SELECT t.tenant_id, t.id, ARRAY(SELECT jsonb_array_elements_text(s.reasons)), s.feedback,
                $3, t.recorded_at, $3, t.recorded_at
           FROM turned t
           -- A little apart from round to round, as no two rounds are the same.
           JOIN said s ON s.outcome = t.outcome
            AND (t.place * 100 / t.every + abs(hashtext(t.recorded_at::date::text)) % 7) % 100 >= s.over
            AND (t.place * 100 / t.every + abs(hashtext(t.recorded_at::date::text)) % 7) % 100 < s.up_to`,
        [
          tenantId,
          JSON.stringify(
            said.map(([outcome, upTo, reasons, feedback]) => ({
              outcome,
              up_to: upTo,
              reasons,
              feedback,
            })),
          ),
          manager,
        ],
      );
    },
  );
}
