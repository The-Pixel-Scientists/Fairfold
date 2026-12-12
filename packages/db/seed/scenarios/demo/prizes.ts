// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's prize and staged challenge (issues 117 and 118). Both run
// on the same rounds, stages, reviews and decisions as its grants; the kind
// of programme sets the stages a round starts with and the words people see,
// and an administrator can change every one of those words.
//
//   Coast Code Prize, 2026: closed six weeks ago. Five entries: one left
//     out at Entries, four judged by the outside panel, one winner, paid.
//   Net Zero Coast Challenge, 2026: closed two months ago. Seven entries:
//     two left out at Entries, two after the first round of judging, three
//     finalists scored again at Final judging, one winner with the first
//     half of its prize paid and the rest waiting on its pilot report.
//
// Every group and person is invented, every address ends in .example and
// every postcode is fictional (../../synthetic.ts).

import type { Application, Criterion, Programme, Review } from '../../scenario.ts';
import { fictionalPostcode } from '../../synthetic.ts';

/** A wall-clock time `days` from the day the seed runs, to the minute, as hollinsea.ts counts. */
const fromSeeding = (days: number, time: string) =>
  `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${time}`;

const TOM = ['Tom', 'Charlton'] as const;
const GRACE = ['Grace', 'Milburn'] as const;
const DEV = ['Dev', 'Ramsay'] as const;

/** What an entrant is asked: short, as a prize should be. */
const entryForm = (what: string) => ({
  sections: [
    {
      id: 's_entry',
      title: 'Your entry',
      fields: [
        {
          id: 'f_title',
          type: 'short_text',
          label: 'What is your entry called?',
          required: true,
          maxCharacters: 120,
        },
        {
          id: 'f_summary',
          type: 'long_text',
          label: what,
          required: true,
          maxWords: 300,
        },
        {
          id: 'f_team',
          type: 'short_text',
          label: 'Who is in your team?',
          hint: 'First names and roles are enough.',
          required: true,
          maxCharacters: 200,
        },
      ],
    },
  ],
});

const templates = (prize: string) => ({
  accepted: {
    subject: '{{programme_title}}: you have won',
    body: [
      'Dear {{given_name}},',
      '',
      `The panel has chosen ${prize} as the winner of {{programme_title}} ({{round_title}}). Congratulations to everyone at {{organisation_name}}.`,
      '',
      'Your prize is {{award_amount}}. Sign in to see what happens next:',
      '{{portal_link}}',
    ].join('\n'),
  },
  waitlisted: {
    subject: '{{programme_title}}: your entry is on our reserve list',
    body: [
      'Dear {{given_name}},',
      '',
      'Thank you for entering {{programme_title}} ({{round_title}}) for {{organisation_name}}. Your entry is on our reserve list, and we will email you if that changes.',
      '',
      '{{portal_link}}',
    ].join('\n'),
  },
  declined: {
    subject: '{{programme_title}}: the panel’s decision',
    body: [
      'Dear {{given_name}},',
      '',
      'Thank you for entering {{programme_title}} ({{round_title}}) for {{organisation_name}}. The panel has not chosen your entry this time. We hope you will enter again.',
      '',
      '{{portal_link}}',
    ].join('\n'),
  },
});

let postcode = 9_000;

/** An entry: who, for which group, what it is, and where it has got to. */
function entry(
  applicant: readonly [string, string],
  group: readonly [name: string, legalForm: string, street: string, town: string],
  answers: readonly [title: string, summary: string, team: string],
  sent: number,
  extra: Pick<Application, 'stage'> & Partial<Pick<Application, 'reviews' | 'decision'>>,
): Application {
  const [name, legalForm, addressLine1, town] = group;
  const [title, summary, team] = answers;
  postcode += 41;
  return {
    applicant,
    organisation: { name, legalForm, addressLine1, town, postcode: fictionalPostcode(postcode) },
    answers: { f_title: title, f_summary: summary, f_team: team },
    startedAt: fromSeeding(sent - 9, '19:30'),
    submittedAt: fromSeeding(sent, '21:05'),
    ...extra,
  };
}

type Score = readonly [score: number, comment: string];

const review = (
  reviewer: readonly [string, string],
  scores: readonly Score[],
  stage?: string,
): Review => ({
  reviewer,
  scores,
  submitted: true,
  ...(stage === undefined ? {} : { stage }),
});

const declined = { outcome: 'declined', released: true } as const;

const judging: readonly Criterion[] = [
  {
    label: 'Use to the community',
    guidance: 'Would people on the coast use this, and would it make a difference to them?',
    weight: 2,
  },
  {
    label: 'How well it works',
    guidance: 'Did the team show it working, not just describe it?',
    weight: 1,
  },
  {
    label: 'Originality',
    guidance: 'Is it a fresh idea, or a fresh take on an old one?',
    weight: 1,
  },
];

export const coastCodePrize: Programme = {
  kind: 'prize',
  title: 'Coast Code Prize',
  summary: 'A prize of £2,500 for the best app or website made by young people for their town.',
  description:
    'Teams of young people aged 14 to 25 build something useful for the coast, and an outside panel of people who work in technology on the coast judges the entries.',
  status: 'closed',
  templates: templates('your entry'),
  rounds: [
    {
      title: '2026',
      opensAt: fromSeeding(-110, '09:00'),
      closesAt: fromSeeding(-42, '17:00'),
      timezone: 'Europe/London',
      budgetMinor: 2_500_00,
      awardMinMinor: 2_500_00,
      awardMaxMinor: 2_500_00,
      latePolicy: 'refuse',
      stages: [{ name: 'Entries' }, { name: 'Judging', criteria: judging }],
      form: entryForm('What does it do, who is it for, and how did you make it?'),
      reviewers: [TOM, GRACE, DEV],
      applications: [
        entry(
          ['Isla', 'Ridley'],
          [
            'Coldwell Coders',
            'unincorporated_group',
            'The Lifeboat Room, Harbour Bank',
            'Coldwell Staithes',
          ],
          [
            'Tide Times for Crews',
            'A phone app that tells the inshore crews the tide, the swell and which slipways are clear, in big text that works with wet hands. Six crews tested it over the summer.',
            'Isla (code), Ben (design), Kasia (testing with the crews)',
          ],
          -50,
          {
            stage: 'Judging',
            reviews: [
              review(TOM, [
                [5, 'The crews use it. That is the whole test.'],
                [5, 'Worked first time on my phone, wet hands and all.'],
                [4, 'Tide apps exist; one built with the crews does not.'],
              ]),
              review(GRACE, [
                [5, 'Clear need, clear users.'],
                [4, 'Solid. Offline mode would help.'],
                [4, 'Simple and right.'],
              ]),
              review(DEV, [
                [4, 'Useful to a small group, very useful to them.'],
                [5, 'Best built of the entries.'],
                [3, 'Familiar idea, well done.'],
              ]),
            ],
            decision: { outcome: 'accepted', amountMinor: 2_500_00, released: true },
          },
        ),
        entry(
          ['Kofi', 'Mensah'],
          [
            'Brantmoor Youth Hub',
            'charitable_incorporated_organisation',
            '12 Station Road',
            'Brantmoor',
          ],
          [
            'Bus Buddy',
            'A website that shows the next buses from Brantmoor in plain words, and which ones have room for a wheelchair or a pram.',
            'Kofi, Ama and Rhys, with help from the youth workers',
          ],
          -46,
          {
            stage: 'Judging',
            reviews: [
              review(TOM, [
                [4, 'A real gap for people with prams and chairs.'],
                [2, 'The live times did not load when I tried it.'],
                [4, 'The space-on-board idea is new.'],
              ]),
              review(GRACE, [
                [4, 'Good idea, needs the operator’s data.'],
                [3, 'Half working.'],
                [4, 'Fresh.'],
              ]),
              review(DEV, [
                [3, 'Useful if the data comes.'],
                [2, 'Not working yet.'],
                [4, 'Good thinking.'],
              ]),
            ],
            decision: declined,
          },
        ),
        entry(
          ['Ellie', 'Dodd'],
          [
            'Kettlewick Library Friends',
            'unincorporated_group',
            'The Old Reading Room',
            'Kettlewick',
          ],
          [
            'Kettlewick Then and Now',
            'An online map of old photographs of the village beside new ones taken from the same spot, with stories recorded by older residents.',
            'Ellie and four sixth formers',
          ],
          -44,
          {
            stage: 'Judging',
            reviews: [
              review(TOM, [
                [3, 'Lovely, but who will use it after the launch?'],
                [4, 'Works well.'],
                [3, 'Done before elsewhere.'],
              ]),
              review(GRACE, [
                [3, 'Brings generations together.'],
                [4, 'Polished.'],
                [3, 'Familiar.'],
              ]),
              review(DEV, [
                [3, 'A good village project.'],
                [4, 'Nicely made.'],
                [2, 'Not new.'],
              ]),
            ],
            decision: declined,
          },
        ),
        entry(
          ['Harry', 'Lowther'],
          [
            'Edderby Colliery Robotics Club',
            'unincorporated_group',
            'Miners’ Welfare Hall',
            'Edderby Colliery',
          ],
          [
            'Litter Picker Bot',
            'A small robot that finds litter on the beach with a camera and maps it, so volunteers know where to go first.',
            'Harry and the Thursday robotics club',
          ],
          -43,
          {
            stage: 'Judging',
            reviews: [
              review(TOM, [
                [3, 'The map is the useful part.'],
                [3, 'It found cans, not plastic.'],
                [5, 'The most original entry.'],
              ]),
              review(GRACE, [
                [3, 'Fun, and gets people to the beach.'],
                [3, 'Early days.'],
                [5, 'Brilliant idea.'],
              ]),
              review(DEV, [
                [2, 'Volunteers can see litter already.'],
                [3, 'Works in a demo.'],
                [4, 'Original.'],
              ]),
            ],
            decision: declined,
          },
        ),
        entry(
          ['Amira', 'Haddad'],
          [
            'Low Fellgate Coding Club',
            'unincorporated_group',
            'Community Centre, Fell Road',
            'Low Fellgate',
          ],
          ['Quiz Night', 'A quiz website for our club’s Friday nights.', 'Amira'],
          -43,
          // Left out at Entries: built for one club, not for the town.
          { stage: 'Entries', decision: declined },
        ),
      ],
    },
  ],
};

const firstRound: readonly Criterion[] = [
  {
    label: 'Carbon saved',
    guidance:
      'How much carbon could the idea save on the coast in a year, on the team’s own figures?',
    weight: 2,
  },
  {
    label: 'Can it be done here',
    guidance: 'Could it work on this coast, with the people and money it has?',
    weight: 1,
  },
];

const finalRound: readonly Criterion[] = [
  {
    label: 'Carbon saved',
    guidance: 'Having seen the pilot plan, how much carbon will it save in its first year?',
    weight: 2,
  },
  {
    label: 'Who benefits',
    guidance:
      'Does it help the people who pay most for energy, or only those who can afford to change?',
    weight: 2,
  },
  {
    label: 'The team',
    guidance: 'Can this team run a pilot and see it through?',
    weight: 1,
  },
];

const FIRST = 'First round of judging';

const firstScores = (
  tom: readonly [Score, Score],
  grace: readonly [Score, Score],
  dev: readonly [Score, Score],
  stage?: string,
) => [review(TOM, tom, stage), review(GRACE, grace, stage), review(DEV, dev, stage)];

export const netZeroChallenge: Programme = {
  kind: 'challenge',
  title: 'Net Zero Coast Challenge',
  summary:
    'A staged challenge with a £10,000 prize to pilot the best local idea for cutting carbon on the coast.',
  description:
    'Groups enter an idea, an outside panel picks a shortlist to work it up into a pilot plan, and the panel scores the finalists again before choosing the winner, who is paid half up front and half when the pilot reports.',
  status: 'closed',
  templates: templates('your idea'),
  rounds: [
    {
      title: '2026',
      opensAt: fromSeeding(-140, '09:00'),
      closesAt: fromSeeding(-60, '17:00'),
      timezone: 'Europe/London',
      budgetMinor: 10_000_00,
      awardMinMinor: 10_000_00,
      awardMaxMinor: 10_000_00,
      latePolicy: 'refuse',
      stages: [
        { name: 'Entries' },
        { name: FIRST, criteria: firstRound },
        { name: 'Final judging', criteria: finalRound },
      ],
      form: entryForm('What is your idea, how much carbon could it save, and who would it help?'),
      reviewers: [TOM, GRACE, DEV],
      applications: [
        entry(
          ['Nadia', 'Pearson'],
          [
            'Staithes Tidal Energy Club',
            'community_benefit_society',
            'The Net Loft, Harbour Bank',
            'Coldwell Staithes',
          ],
          [
            'Harbour heat pump',
            'Draw heat from the harbour water to warm the lifeboat station, the fish market and twelve harbour cottages through one shared heat pump, owned by the people it heats.',
            'Nadia (engineer), Joe (treasurer), and the harbour cottages’ residents group',
          ],
          -66,
          {
            stage: 'Final judging',
            reviews: [
              ...firstScores(
                [
                  [5, 'Big saving, and the harbour is right there.'],
                  [4, 'Needs a survey of the water.'],
                ],
                [
                  [5, 'The strongest idea.'],
                  [4, 'Ownership plan is sound.'],
                ],
                [
                  [4, 'Good figures.'],
                  [4, 'Feasible with the right partner.'],
                ],
                FIRST,
              ),
              review(TOM, [
                [5, 'The pilot plan backs up the figures.'],
                [5, 'Cottages on prepayment meters come first.'],
                [5, 'A strong team.'],
              ]),
              review(GRACE, [
                [5, 'Convincing.'],
                [5, 'Shared ownership keeps the savings local.'],
                [4, 'Needs a project manager for the build.'],
              ]),
              review(DEV, [
                [4, 'Solid.'],
                [5, 'Clear who gains.'],
                [4, 'Good partners.'],
              ]),
            ],
            decision: { outcome: 'accepted', amountMinor: 10_000_00, released: true },
          },
        ),
        entry(
          ['Liam', 'Wheatley'],
          [
            'Brantmoor Allotment Society',
            'unincorporated_group',
            'Allotments, Mill Lane',
            'Brantmoor',
          ],
          [
            'Shared electric van',
            'An electric van the allotments, the food bank and the market traders book by the hour, in place of six old diesel vans.',
            'Liam and the allotment committee',
          ],
          -64,
          {
            stage: 'Final judging',
            reviews: [
              ...firstScores(
                [
                  [4, 'Six vans off the road.'],
                  [4, 'Booking is the hard part.'],
                ],
                [
                  [4, 'Good.'],
                  [3, 'Who insures it?'],
                ],
                [
                  [4, 'Clear saving.'],
                  [4, 'Doable.'],
                ],
                FIRST,
              ),
              review(TOM, [
                [4, 'Figures hold up.'],
                [3, 'Helps traders more than households.'],
                [4, 'Good committee.'],
              ]),
              review(GRACE, [
                [3, 'Smaller saving than the harbour.'],
                [3, 'Fair.'],
                [4, 'Capable.'],
              ]),
              review(DEV, [
                [4, 'Solid.'],
                [3, 'Narrow benefit.'],
                [4, 'Good.'],
              ]),
            ],
            decision: declined,
          },
        ),
        entry(
          ['Megan', 'Hindmarsh'],
          ['Hollinsea Repair Café', 'unincorporated_group', 'St Hild’s Church Hall', 'Hollinsea'],
          [
            'Fix it, don’t bin it',
            'Double the repair café to two days a week with a bike and e-bike workshop, keeping things out of landfill and people on two wheels.',
            'Megan and eleven volunteer fixers',
          ],
          -63,
          {
            stage: 'Final judging',
            reviews: [
              ...firstScores(
                [
                  [3, 'Modest saving, real people.'],
                  [5, 'Already running.'],
                ],
                [
                  [4, 'Good.'],
                  [5, 'Proven.'],
                ],
                [
                  [3, 'Small.'],
                  [5, 'Easy to do.'],
                ],
                FIRST,
              ),
              review(TOM, [
                [3, 'Smaller than the others.'],
                [5, 'Open to everyone.'],
                [5, 'Proven team.'],
              ]),
              review(GRACE, [
                [3, 'Modest.'],
                [4, 'Broad benefit.'],
                [5, 'Very capable.'],
              ]),
              review(DEV, [
                [2, 'Hard to count the carbon.'],
                [4, 'Good reach.'],
                [5, 'They will do it.'],
              ]),
            ],
            decision: declined,
          },
        ),
        entry(
          ['Sunil', 'Varma'],
          [
            'Kettlewick Village Hall',
            'charitable_incorporated_organisation',
            'Front Street',
            'Kettlewick',
          ],
          [
            'Solar on the hall',
            'Solar panels and a battery for the village hall, with the spare power sold to the shop next door.',
            'Sunil and the hall trustees',
          ],
          -62,
          {
            stage: FIRST,
            reviews: firstScores(
              [
                [2, 'Small roof, small saving.'],
                [4, 'Straightforward.'],
              ],
              [
                [3, 'Fine.'],
                [4, 'Easy.'],
              ],
              [
                [2, 'Better funded by a loan.'],
                [4, 'Simple.'],
              ],
            ),
            decision: declined,
          },
        ),
        entry(
          ['Beth', 'Tweddle'],
          [
            'Low Fellgate Warm Homes Group',
            'community_interest_company',
            '4 Fell Road',
            'Low Fellgate',
          ],
          [
            'Draught-proofing street by street',
            'Volunteers draught-proof every house on one street at a time, starting with the coldest homes.',
            'Beth and the warm homes volunteers',
          ],
          -61,
          {
            stage: FIRST,
            reviews: firstScores(
              [
                [3, 'Real saving, hard to prove.'],
                [3, 'Volunteers need training.'],
              ],
              [
                [3, 'Worth doing.'],
                [2, 'Big ask of volunteers.'],
              ],
              [
                [3, 'Good aim.'],
                [3, 'Possible.'],
              ],
            ),
            decision: declined,
          },
        ),
        // Left out at Entries: outside the coast, and an idea for a business.
        entry(
          ['Owen', 'Batey'],
          ['Batey Electrics', 'community_interest_company', 'Unit 3, Quay Yard', 'Brantmoor'],
          ['Electric boilers', 'Fit electric boilers in homes at cost.', 'Owen'],
          -61,
          { stage: 'Entries', decision: declined },
        ),
        entry(
          ['Joe', 'Ogle'],
          [
            'Edderby Colliery Youth Forum',
            'unincorporated_group',
            'Miners’ Welfare Hall',
            'Edderby Colliery',
          ],
          [
            'Lights off',
            'Posters in school reminding people to switch the lights off.',
            'Joe and the youth forum',
          ],
          -60,
          { stage: 'Entries', decision: declined },
        ),
      ],
    },
  ],
};
