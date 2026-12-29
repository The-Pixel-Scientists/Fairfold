// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Green Corners Fund: the demo's round that is waiting for its panel, with
// every review in. Six assessors read eighteen applications, three to each: no
// two applications have the same three, and every pair of assessors shares some.
//
// They do not mark alike. Dev Ramsay marks lower than the others on the same
// applications, and Tom Charlton higher. The money runs out part way down the
// list, and who is above that line depends on who happened to read them:
// GREEN_CORNERS below says how good each application is, and assessorMarks()
// turns that into what each assessor gave it. A seventh assessor stood in for
// two reviews, too few to say anything about how they mark.
//
// Every group, person and address is invented (../../synthetic.ts).

import type { Application, Criterion, Programme, Review } from '../../scenario.ts';
import { fictionalPostcode } from '../../synthetic.ts';
import { generator } from '../../volume.ts';
import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const day = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

export const GREENING = 'Green Corners Fund';
const CLOSED = -26;

type Name = readonly [givenName: string, familyName: string];
const TOM = ['Tom', 'Charlton'] as const;
const GRACE = ['Grace', 'Milburn'] as const;
const DEV = ['Dev', 'Ramsay'] as const;
const FEMI = ['Femi', 'Adeyemi'] as const;
const BETHAN = ['Bethan', 'Rees'] as const;
const NUALA = ['Nuala', 'Keane'] as const;
const STUART = ['Stuart', 'Lyle'] as const;

/** Assessors this round needs beside the three the foundation already has. */
export const greeningAssessors = [FEMI, BETHAN, NUALA, STUART];

/** How far each marks from the others on the same application, in points on the 1 to 5 scale. */
const LEANS: readonly (readonly [who: Name, lean: number])[] = [
  [DEV, -0.85],
  [TOM, 0.75],
  [GRACE, 0.05],
  [FEMI, -0.1],
  [BETHAN, 0.1],
  [NUALA, 0],
  [STUART, 0],
];

/** Read as a fourth assessor by Stuart Lyle, the week Nuala Keane was away. */
const STAND_IN = 6;

export const greeningRubric: readonly Criterion[] = [
  {
    label: 'Need for the space',
    guidance: 'Who lives nearby, what they have now, and how the group knows.',
    weight: 3,
    levels: [
      'No sign that anybody nearby lacks a green space.',
      'Says there is a need, with nothing to back it up.',
      'Some evidence, such as a survey or a petition, but thin on who misses out.',
      'Clear evidence from residents, with figures for the streets around it.',
      'Strong evidence from several sources, and the people who miss out most are named.',
    ],
  },
  {
    label: 'Difference it will make',
    guidance: 'What will have changed a year on, for people and for wildlife.',
    weight: 3,
    levels: [
      'No change described.',
      'A list of activities, with no result for anybody.',
      'A real change for some people or some wildlife, hard to check.',
      'A clear change for people and wildlife, with a sensible way to check it.',
      'A lasting change for many people and for wildlife, checked in a way we could repeat.',
    ],
  },
  {
    label: 'Local people in charge',
    guidance: 'Who had the idea, who makes the decisions, and who will turn up in February.',
    weight: 2,
    levels: [
      'Planned for residents, not with them.',
      'Residents were told about it.',
      'Residents were asked, and some of the plan follows what they said.',
      'Residents shaped the plan and have named jobs in it.',
      'Residents lead it, and there are enough of them to carry on without us.',
    ],
  },
  {
    label: 'Ready to deliver',
    guidance: 'Permission to use the land, a believable budget, and a plan for looking after it.',
    weight: 2,
    levels: [
      'No permission for the land, and costs that do not add up.',
      'Permission or costs are missing.',
      'Permission is likely and the costs are fair, but upkeep is vague.',
      'Permission is in writing, the costs are quoted and upkeep is planned.',
      'Everything is in place to start, with upkeep paid for or shared out for three years.',
    ],
  },
];

/** What assessors write beside a score, by criterion, for a low, a middling and a high one. */
const REMARKS: readonly (readonly [readonly string[], readonly string[], readonly string[]])[] = [
  [
    [
      'I could not tell who goes without at the moment.',
      'There is a park five minutes away. Why is it not enough?',
    ],
    [
      'The survey helps, though only thirty people answered it.',
      'A fair case. I would like to know more about the flats behind the site.',
    ],
    [
      'Nowhere to sit outside for half a mile. They have measured it.',
      'The surgery, the school and the residents all say the same thing.',
    ],
  ],
  [
    [
      'Plenty of planting days, and nothing on what they lead to.',
      'I am not sure what will be different in a year.',
    ],
    [
      'Good for the people who come. Less sure about wildlife.',
      'A sensible aim, but they do not say how they will know.',
    ],
    [
      'Counting visitors and pollinators before and after is simple and will work.',
      'It will still be there and used in five years.',
    ],
  ],
  [
    ['This reads as a plan made in an office.', 'One notice on a lamp post is not asking people.'],
    [
      'Residents were asked. I would like to see more of them on the committee.',
      'A small core group. What happens if two of them move away?',
    ],
    [
      'Twelve residents have already signed up for the watering rota.',
      'The idea came from the tenants, and they are running it.',
    ],
  ],
  [
    ['No word from the landowner yet.', 'The path is priced at half what I would expect.'],
    [
      'The council has said yes in principle. We should see it in writing.',
      'Costs look fair. Upkeep after the first year needs a line in the budget.',
    ],
    [
      'Lease signed, three quotes attached, water supply agreed.',
      'They have done this before on the next street and it is well kept.',
    ],
  ],
];

export interface GreenIdea {
  readonly who: Name;
  readonly group: readonly [name: string, legalForm: string, street: string, town: string];
  readonly title: string;
  readonly summary: string;
  readonly cost: number;
  /** How good it is on each criterion, before anybody marks it. */
  readonly merit: readonly [number, number, number, number];
  /** Which three of the first six in LEANS read it, by position. */
  readonly readers: readonly [number, number, number];
  /** Whether STAND_IN read it too. */
  readonly standIn?: true;
  /** Where a reader saw one thing very differently: who, on which criterion, and what they gave. */
  readonly split?: readonly (readonly [reader: number, criterion: number, mark: number])[];
}

const cio = 'charitable_incorporated_organisation';
const group = 'unincorporated_group';

/** In the order they arrived. */
export const GREEN_CORNERS: readonly GreenIdea[] = [
  {
    who: ['Magda', 'Zielinska'],
    group: ['Edderby Orchard Society', group, '8 Welfare Terrace', 'Edderby Colliery'],
    title: 'An orchard on the welfare field',
    summary: 'Plant thirty heritage apple trees and teach pruning, grafting and pressing.',
    cost: 3_400_00,
    merit: [3.0, 3.4, 3.5, 3.6],
    readers: [1, 2, 5],
  },
  {
    who: ['Vikram', 'Sethi'],
    group: [
      'Hollinsea Rooftop Farm',
      'company_limited_by_guarantee',
      '6 Chandlers Yard',
      'Hollinsea',
    ],
    title: 'Salad from the multi-storey',
    summary: 'Hydroponic salad beds on the top deck of the multi-storey car park.',
    cost: 8_000_00,
    merit: [2.6, 3.0, 2.2, 2.3],
    readers: [0, 2, 4],
    standIn: true,
  },
  {
    who: ['Pauline', 'Ord'],
    group: ['Low Fellgate Surgery Friends', cio, 'The Surgery, Fell Road', 'Low Fellgate'],
    title: 'The waiting garden',
    summary:
      'A small sensory garden outside the surgery, where patients can wait and a weekly gardening group can meet.',
    cost: 3_900_00,
    merit: [4.0, 4.0, 3.7, 4.2],
    readers: [0, 3, 5],
  },
  {
    who: ['Lorna', 'Fenby'],
    group: ['Brantmoor in Bloom', group, 'Town Hall, Station Road', 'Brantmoor'],
    title: 'Hanging baskets for the high street',
    summary: 'Sixty hanging baskets from May to September, watered by a contractor.',
    cost: 4_200_00,
    merit: [2.0, 2.0, 2.1, 3.6],
    readers: [1, 4, 5],
  },
  {
    who: ['Rafiq', 'Hossain'],
    group: ['Harbour Road Mosque Gardeners', cio, '77 Harbour Road', 'Hollinsea'],
    title: 'A garden everybody can use',
    summary:
      'Open the ground beside the mosque as a public garden, with fruit trees, benches and a shared meal at each harvest.',
    cost: 5_200_00,
    merit: [3.7, 3.7, 4.1, 3.6],
    readers: [0, 1, 4],
  },
  {
    who: ['Rhona', 'Blyth'],
    group: ['Moor Road Residents', group, '52 Moor Road', 'Kettlewick'],
    title: 'Planters for Moor Road',
    summary: 'Twenty wooden planters along the main road, filled twice a year by residents.',
    cost: 3_100_00,
    merit: [2.6, 2.5, 3.2, 3.3],
    readers: [0, 3, 4],
  },
  {
    who: ['Ailsa', 'Drummond'],
    group: ['Coldwell Dune Watch', cio, 'The Coastguard Cottage', 'Coldwell Staithes'],
    title: 'Holding the dunes together',
    summary:
      'Plant marram grass and put down boardwalk with volunteers, so visitors stop wearing the dunes away.',
    cost: 5_600_00,
    merit: [3.8, 4.3, 3.6, 4.2],
    readers: [1, 3, 4],
  },
  {
    who: ['Colin', 'Peart'],
    group: ['Kettlewick Bowling Club', group, 'The Green, Moor Road', 'Kettlewick'],
    title: 'A hedge around the green',
    summary: 'Replace the bowling green’s fence with a mixed native hedge and nest boxes.',
    cost: 2_300_00,
    merit: [2.4, 2.9, 2.8, 3.9],
    readers: [1, 3, 5],
  },
  {
    who: ['Marian', 'Stobbs'],
    group: ['Edderby Pit Heap Rangers', group, 'The Lamp Cabin, Pit Lane', 'Edderby Colliery'],
    title: 'Wildflowers on the pit heap',
    summary:
      'Sow two acres of the old colliery heap with native wildflowers, cut a path pushchairs can use, and train ten residents to look after it.',
    cost: 7_400_00,
    merit: [4.4, 4.5, 4.3, 4.1],
    readers: [0, 2, 3],
  },
  {
    who: ['Dougie', 'Nairn'],
    group: ['Staithes Boatyard Trust', cio, 'The Slipway', 'Coldwell Staithes'],
    title: 'Green roofs on the boat sheds',
    summary: 'Sedum roofs on three boat sheds, and a workshop so other groups can build their own.',
    cost: 7_800_00,
    merit: [2.9, 3.6, 3.0, 3.7],
    readers: [2, 3, 4],
    split: [
      [2, 0, 5],
      [4, 0, 2],
    ],
  },
  {
    who: ['Olu', 'Bankole'],
    group: ['Quayside Tenants Together', group, '2 Ropery Court', 'Hollinsea'],
    title: 'A garden instead of a car park',
    summary:
      'Turn the disused car park behind Ropery Court into a garden with raised beds, seating and a rain shelter, planned and run by the tenants.',
    cost: 7_900_00,
    merit: [4.6, 4.2, 4.6, 3.8],
    readers: [1, 2, 4],
  },
  {
    who: ['Heather', 'Raine'],
    group: ['Kettlewick Pond Wardens', group, 'Mill House, Chapel Lane', 'Kettlewick'],
    title: 'Bringing back the village pond',
    summary:
      'Clear the silt from the pond, replant the banks and build a dipping platform for the primary school next door.',
    cost: 6_200_00,
    merit: [3.7, 4.4, 4.0, 4.3],
    readers: [0, 1, 3],
  },
  {
    who: ['Errol', 'Whyte'],
    group: ['Coldwell Car Boot Committee', group, 'The Quay Field', 'Coldwell Staithes'],
    title: 'New turf for the quay field',
    summary: 'Returf the field after the car boot season so it is green for the summer fair.',
    cost: 5_900_00,
    merit: [1.8, 1.8, 2.4, 2.7],
    readers: [0, 2, 5],
    standIn: true,
  },
  {
    who: ['Kenji', 'Moor'],
    group: ['Hollinsea Street Trees', group, '40 Lighthouse Terrace', 'Hollinsea'],
    title: 'Forty trees for four streets',
    summary:
      'Plant forty street trees on the four hottest terraces, each one adopted by the house nearest to it.',
    cost: 7_600_00,
    merit: [4.3, 3.9, 3.8, 3.4],
    readers: [0, 1, 5],
  },
  {
    who: ['Tilly', 'Ashworth'],
    group: ['Fellgate Youth Growers', group, 'The Old Bakery', 'Low Fellgate'],
    title: 'Teenagers grow the food bank’s veg',
    summary:
      'A polytunnel and a paid lead gardener, so fifteen teenagers can grow vegetables for the food bank.',
    cost: 6_500_00,
    merit: [3.9, 3.6, 3.3, 3.0],
    readers: [1, 2, 3],
  },
  {
    who: ['Sanjay', 'Mistry'],
    group: ['Brantmoor Allotment Neighbours', group, 'Plot 1, Moor Bank', 'Brantmoor'],
    title: 'Six plots for people on the waiting list',
    summary:
      'Bring six derelict plots back into use, with shared tools and a mentor each, for families who have waited three years.',
    cost: 4_800_00,
    merit: [4.2, 3.8, 4.1, 4.0],
    readers: [2, 3, 5],
  },
  {
    who: ['Stephanie', 'Carr'],
    group: ['Lighthouse Primary Parents', group, 'Lighthouse Primary School', 'Hollinsea'],
    title: 'From tarmac to trees',
    summary:
      'Lift a third of the playground and plant it, for shade, for lessons outside and for the holiday club.',
    cost: 6_800_00,
    merit: [3.5, 3.7, 3.4, 3.4],
    readers: [2, 4, 5],
  },
  {
    who: ['Gwen', 'Laidler'],
    group: ['Brantmoor Bee Corridor', group, '11 Quarry Road', 'Brantmoor'],
    title: 'A corridor for bees',
    summary:
      'Join up eleven verges with pollinator planting, so bees can cross the town, and count them each summer with the school.',
    cost: 4_500_00,
    merit: [3.6, 4.2, 3.9, 3.7],
    readers: [0, 4, 5],
  },
];

/** What `reader` gives an idea on each criterion: its merit, how the reader leans, and a little chance. */
export function assessorMarks(
  idea: GreenIdea,
  reader: number,
  random: () => number,
): readonly number[] {
  const lean = LEANS[reader]?.[1] ?? 0;
  return idea.merit.map((merit, criterion) => {
    const chance = (random() + random() - 1) * 0.7;
    const given = idea.split?.find(([who, on]) => who === reader && on === criterion)?.[2];
    return given ?? Math.min(5, Math.max(1, Math.round(merit + lean + chance)));
  });
}

const SEED = 34;

/** Every review of the round, by idea and then by reader. */
export function greeningMarks(
  ideas: readonly GreenIdea[] = GREEN_CORNERS,
  seed = SEED,
): readonly (readonly { readonly reader: number; readonly marks: readonly number[] }[])[] {
  const random = generator(seed);
  const marked = ideas.map((idea) =>
    idea.readers.map((reader) => ({ reader, marks: assessorMarks(idea, reader, random) })),
  );
  return marked.map((reviews, index) => {
    const idea = ideas[index];
    return idea?.standIn
      ? [...reviews, { reader: STAND_IN, marks: assessorMarks(idea, STAND_IN, random) }]
      : reviews;
  });
}

/** Reviews in words as well as marks: a remark beside most scores, and a line for the panel. */
function reviewsOf(): readonly (readonly Review[])[] {
  const random = generator(SEED + 1);
  return greeningMarks().map((reviews, index) => {
    const said = new Set<string>();
    return reviews.map(({ reader, marks }, turn): Review => {
      const mean = marks.reduce((total, mark) => total + mark, 0) / marks.length;
      return {
        reviewer: LEANS[reader]?.[0] ?? GRACE,
        submitted: true,
        stage: 'Assessment',
        scores: marks.map((mark, criterion): readonly [number, string] => {
          const choices = (REMARKS[criterion]?.[mark <= 2 ? 0 : mark === 3 ? 1 : 2] ?? []).filter(
            (remark) => !said.has(remark),
          );
          const remark =
            random() < 0.7 ? choices[Math.floor(random() * choices.length)] : undefined;
          if (remark !== undefined) said.add(remark);
          return [mark, remark ?? ''];
        }),
        answers: [verdict(mean, index + turn)],
      };
    });
  });
}

const VERDICTS: readonly (readonly [atLeast: number, words: readonly string[]])[] = [
  [
    4,
    [
      'A good use of a neglected corner. I would be happy to see it funded.',
      'The people behind it are the strongest part of the application. Fund it.',
      'Practical, wanted and ready to start. Fund it.',
    ],
  ],
  [
    3,
    [
      'I would fund this if there is money left. It needs a firmer plan for upkeep.',
      'Worth talking to them about the budget before the panel meets.',
      'The need is real. I am less sure the design answers it.',
    ],
  ],
  [
    0,
    [
      'Not ready this time. I would encourage them to come back with permission for the land.',
      'I could not see who would be better off in a year. Do not fund.',
      'More about how it looks than who it is for. Do not fund.',
    ],
  ],
];

function verdict(mean: number, turn: number): string {
  const words = VERDICTS.find(([atLeast]) => mean >= atLeast)?.[1] ?? [];
  return words[turn % words.length] ?? '';
}

const form = {
  sections: [
    {
      id: 's_project',
      title: 'Your green corner',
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
          label: 'What will you do, and where?',
          required: true,
          maxWords: 300,
        },
        {
          id: 'f_requested',
          type: 'currency',
          label: 'How much would you like from us?',
          hint: 'Between £1,000 and £8,000.',
          required: true,
          minMinor: 1_000_00,
          maxMinor: 8_000_00,
        },
      ],
    },
  ],
};

const letter = (first: string) =>
  ['Dear {{given_name}},', '', first, '', 'Sign in to read more:', '{{portal_link}}'].join('\n');

const templates = {
  accepted: {
    subject: '{{programme_title}}: we would like to fund your project',
    body: letter(
      'We are delighted to award {{organisation_name}} {{award_amount}} from {{programme_title}} ({{round_title}}).',
    ),
  },
  waitlisted: {
    subject: '{{programme_title}}: you are on our reserve list',
    body: letter(
      'Thank you for applying to {{programme_title}} ({{round_title}}). {{organisation_name}} is on our reserve list, and we will email you if that changes.',
    ),
  },
  declined: {
    subject: '{{programme_title}}: our decision',
    body: letter(
      'Thank you for applying to {{programme_title}} ({{round_title}}). We are sorry that we cannot fund {{organisation_name}} this time.',
    ),
  },
};

let postcode = 21_000;

function applications(): readonly Application[] {
  const reviews = reviewsOf();
  return GREEN_CORNERS.map((idea, index): Application => {
    const [name, legalForm, addressLine1, town] = idea.group;
    postcode += 31;
    const sent = CLOSED - 17 + index;
    return {
      applicant: idea.who,
      organisation: {
        name,
        legalForm,
        addressLine1,
        town,
        postcode: fictionalPostcode(postcode),
      },
      answers: {
        f_title: idea.title,
        f_summary: idea.summary,
        f_requested: { amountMinor: idea.cost, currency: 'GBP' },
      },
      startedAt: `${day(sent - 9)}T19:20`,
      submittedAt: `${day(sent)}T${String(9 + (index % 7)).padStart(2, '0')}:35`,
      stage: 'Assessment',
      reviews: reviews[index] ?? [],
    };
  });
}

/**
 * The next round, open now: who has started, on what, how many days ago they
 * began and last worked on it, and when they sent it if they have.
 */
export const SPRING: readonly {
  readonly who: Name;
  readonly group: GreenIdea['group'];
  readonly title: string;
  readonly summary?: string;
  readonly cost?: number;
  readonly started: number;
  readonly worked: number;
  readonly sent?: number;
}[] = [
  {
    who: ['Ewan', 'Tait'],
    group: ['Harbour Steps Residents', group, '14 Harbour Steps', 'Hollinsea'],
    title: 'Pots on the harbour steps',
    summary: 'Salt-proof planting in sixty pots up the harbour steps, watered by the residents.',
    cost: 2_200_00,
    started: 13,
    worked: 9,
    sent: 9,
  },
  {
    who: ['Shabnam', 'Iqbal'],
    group: ['Moor Road Mothers', group, 'Moor Road Centre', 'Brantmoor'],
    title: 'A shady corner for the playground',
    summary: 'Four trees and a willow tunnel at the hot end of the playground.',
    cost: 3_600_00,
    started: 12,
    worked: 5,
    sent: 5,
  },
  {
    who: ['Gordon', 'Hesketh'],
    group: ['Kettlewick Bowling Club', group, 'The Green, Mill Lane', 'Kettlewick'],
    title: 'A meadow round the bowling green',
    summary: 'Stop mowing the banks, sow wildflowers and put in two benches.',
    cost: 1_800_00,
    started: 10,
    worked: 3,
    sent: 3,
  },
  {
    who: ['Precious', 'Nwosu'],
    group: ['Quayside Allotment Society', group, 'Plot 1, Quay Lane', 'Coldwell'],
    title: 'A shared shed and a water butt each',
    summary: 'Store rainwater on all thirty plots, and one shed for tools anyone can borrow.',
    cost: 5_400_00,
    started: 9,
    worked: 1,
    sent: 1,
  },
  {
    who: ['Alasdair', 'Munro'],
    group: ['Fell End Tree Wardens', group, '2 Fell End', 'Low Fellgate'],
    title: 'A nursery for street trees',
    started: 13,
    worked: 12,
  },
  {
    who: ['Joan', 'Applegarth'],
    group: ['St Hild’s Churchyard Friends', cio, 'St Hild’s, Church Row', 'Kettlewick'],
    title: 'Snowdrops and seats',
    summary: 'Clear the brambles from the north side and make a path that a wheelchair can use.',
    started: 11,
    worked: 8,
  },
  {
    who: ['Tariq', 'Aziz'],
    group: ['Brantmoor Skate Collective', group, 'Unit 5, Station Yard', 'Brantmoor'],
    title: 'Trees for the skate park',
    summary: 'Shade and somewhere to sit beside the bowls, chosen by the people who skate there.',
    cost: 4_700_00,
    started: 9,
    worked: 2,
  },
  {
    who: ['Mairi', 'Sinclair'],
    group: ['Coldwell Dune Watch', cio, 'The Lifeboat House', 'Coldwell'],
    title: 'Marram grass, by hand',
    summary: 'Replant the gap that the storm made, with the primary school.',
    started: 6,
    worked: 2,
  },
  {
    who: ['Kasia', 'Nowak'],
    group: ['Pit Row Neighbours', group, '31 Pit Row', 'Edderby Colliery'],
    title: 'The back lane garden',
    started: 5,
    worked: 5,
  },
  {
    who: ['Desmond', 'Clarke'],
    group: ['Windrush Garden Club', group, 'Community Centre, Dock Street', 'Hollinsea'],
    title: 'Callaloo and collards',
    summary: 'Two raised beds growing the food our older members grew up with.',
    cost: 2_900_00,
    started: 4,
    worked: 0,
  },
  {
    who: ['Beth', 'Hollis'],
    group: ['Low Fellgate Scouts', group, 'The Hut, Beck Side', 'Low Fellgate'],
    title: 'A pond we can stand beside',
    started: 1,
    worked: 1,
  },
];

const SPRING_TITLE = 'Spring 2027';

function springApplications(): readonly Application[] {
  return SPRING.map(({ who, group: [name, legalForm, addressLine1, town], ...one }, index) => {
    postcode += 31;
    return {
      applicant: who,
      organisation: { name, legalForm, addressLine1, town, postcode: fictionalPostcode(postcode) },
      answers: {
        f_title: one.title,
        ...(one.summary === undefined ? {} : { f_summary: one.summary }),
        ...(one.cost === undefined
          ? {}
          : { f_requested: { amountMinor: one.cost, currency: 'GBP' } }),
      },
      startedAt: `${day(-one.started)}T${String(8 + (index % 4)).padStart(2, '0')}:15`,
      ...(one.sent === undefined ? {} : { submittedAt: `${day(-one.sent)}T12:40` }),
      stage: 'Checks',
    };
  });
}

export const greenCorners: Programme = {
  title: GREENING,
  summary: 'Grants of £1,000 to £8,000 to turn neglected corners into green places people use.',
  description:
    'For groups who want to plant, clear, restore or open up a piece of ground near where they live. Three assessors read every application, and a panel of residents and trustees makes the awards.',
  status: 'open',
  templates,
  rounds: [
    {
      title: SPRING_TITLE,
      opensAt: `${day(-14)}T09:00`,
      closesAt: `${day(38)}T17:00`,
      timezone: 'Europe/London',
      budgetMinor: 60_000_00,
      awardMinMinor: 1_000_00,
      awardMaxMinor: 8_000_00,
      latePolicy: 'refuse',
      stages: [
        { name: 'Checks' },
        { name: 'Assessment', criteria: greeningRubric },
        { name: 'Panel' },
      ],
      form,
      applications: springApplications(),
    },
    {
      title: 'Winter 2026',
      opensAt: `${day(CLOSED - 42)}T09:00`,
      closesAt: `${day(CLOSED)}T17:00`,
      timezone: 'Europe/London',
      budgetMinor: 60_000_00,
      awardMinMinor: 1_000_00,
      awardMaxMinor: 8_000_00,
      latePolicy: 'refuse',
      stages: [
        { name: 'Checks' },
        {
          name: 'Assessment',
          criteria: greeningRubric,
          // Some of its assessors mark low and some high, so the panel sees both scores.
          adjustScores: true,
          questions: [
            {
              label: 'What should the panel know?',
              guidance: 'One or two sentences. Would you fund it, and why?',
              required: true,
            },
          ],
        },
        { name: 'Panel' },
      ],
      form,
      reviewers: LEANS.map(([who]) => who),
      applications: applications(),
    },
  ],
};

/** Roughly what each group would spend the money on, which is what "Asked for" adds up. */
const COSTS = [
  ['Plants, soil and materials', 0.55],
  ['Skilled help', 0.3],
  ['Tools and safety kit', 0.15],
] as const;

async function writeCosts(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const { rows } = await client.query<{ id: string; asked: number; year: number }>(
    `SELECT a.id, (a.answers->'f_requested'->>'amountMinor')::float8 AS asked,
            extract(year FROM a.submitted_at)::int AS year
       FROM grants.application a
       JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
       JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
      WHERE a.tenant_id = $1 AND p.title = $2 AND a.submitted_at IS NOT NULL
      ORDER BY a.submitted_at`,
    [tenantId, GREENING],
  );
  const manager = writer.member('programme_manager');
  for (const { id, asked, year } of rows) {
    let left = asked;
    for (const [index, [category, share]] of COSTS.entries()) {
      const minor =
        index === COSTS.length - 1 ? left : Math.round((asked * share) / 10_000) * 10_000;
      left -= minor;
      await insert('grants.budget_line', {
        tenant_id: tenantId,
        application_id: id,
        category,
        year: year + 1,
        planned_minor: minor,
        position: index + 1,
        created_by: manager,
      });
    }
  }
}

/** Reviews arrive over a fortnight, some before breakfast and some late at night, and not all at once. */
export async function writeGreening(writer: PartWriter): Promise<void> {
  const { client, tenantId } = writer;
  await writeCosts(writer);
  // Some have not looked at theirs for a week or more.
  await backdated(client, [['grants.application', 'set_updated_at']], async () => {
    for (const { who, worked } of SPRING) {
      await client.query(
        `UPDATE grants.application a SET updated_at = greatest(a.created_at, now() - make_interval(days => $3))
           FROM party.person p, grants.round r
          WHERE a.tenant_id = $1 AND p.tenant_id = a.tenant_id AND p.id = a.applicant_person_id
            AND r.tenant_id = a.tenant_id AND r.id = a.round_id AND r.title = $2
            AND a.status = 'draft' AND p.given_name = $4 AND p.family_name = $5`,
        [tenantId, SPRING_TITLE, worked, ...who],
      );
    }
  });
  await backdated(
    client,
    [
      ['grants.assignment', 'check_assignment_change'],
      ['grants.assignment', 'set_updated_at'],
    ],
    async () => {
      await client.query(
        `WITH turns AS (
           SELECT s.id, s.created_at,
                  row_number() OVER (PARTITION BY s.reviewer_membership_id ORDER BY a.submitted_at) AS turn,
                  dense_rank() OVER (ORDER BY s.reviewer_membership_id) AS person
             FROM grants.assignment s
             JOIN grants.application a ON a.tenant_id = s.tenant_id AND a.id = s.application_id
             JOIN grants.round r ON r.tenant_id = s.tenant_id AND r.id = s.round_id
             JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
            WHERE s.tenant_id = $1 AND p.title = $2
         ), timed AS (
           SELECT id, date_trunc('day', created_at)
                      + make_interval(days => (turn * 2 - person % 2)::int,
                                      hours => (7 + (turn * 5 + person * 3) % 15)::int,
                                      mins => (turn * 17 + person * 11)::int % 60) AS at
             FROM turns
         )
         UPDATE grants.assignment s SET submitted_at = t.at, updated_at = t.at
           FROM timed t WHERE s.tenant_id = $1 AND s.id = t.id`,
        [tenantId, GREENING],
      );
    },
  );
}
