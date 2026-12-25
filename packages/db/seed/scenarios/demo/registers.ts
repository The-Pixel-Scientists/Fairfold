// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's registers (#394, ADR 0069), on top of the groups and
// meetings in tools.ts:
//
//   Risks      thirteen, judged every quarter for over a year, so the
//              picture moves; one review overdue, one risk nobody owns, one
//              closed, and actions on the worst.
//   Policies   nine: most in force and mostly read, one with a new version
//              in draft, one due for review, one still to be approved.
//   Incidents  nine over two years, two of them open.
//   Trustees   the chair has taken up her invitation, and is a persona
//              (aileen.forsyth@board.hollinsea.example); one trustee has an
//              invitation waiting and one let theirs run out.
//   Proposals  the board is asked for one decision this week, with two
//              answers in and the chair's still to come, and one was settled
//              the same way a month ago.
//   Interests  an assessor has declared one in a group whose application is
//              at panel, so sharing out reviews has something to check.
//
// Every name and event is invented. No invitation can be taken up: each
// holds the hash of a random token that is kept nowhere.

import { createHash, randomBytes } from 'node:crypto';

import { type PartWriter, personEmail } from '../wave1/write.ts';
import { backdated, staffMember } from './desk.ts';

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);
const day = (days: number) => at(days).toISOString().slice(0, 10);

const MAEVE = ['Maeve', 'Robson'] as const;
const CALLUM = ['Callum', 'Armstrong'] as const;
const HANNAH = ['Hannah', 'Bell'] as const;
const SAM = ['Sam', 'Teasdale'] as const;
const IMOGEN = ['Imogen', 'Shaw'] as const;
const GRACE = ['Grace', 'Milburn'] as const;
type Name = readonly [given: string, family: string];

/** The chair of trustees, who has an account and is a persona in the portal. */
export const TRUSTEE = ['Aileen', 'Forsyth'] as const;

type Judged = readonly [on: number, likelihood: number, impact: number, note?: string];

interface Risk {
  readonly title: string;
  readonly category: string;
  readonly description: string;
  readonly controls: string;
  readonly owner?: Name;
  readonly committee?: true;
  readonly response?: 'reduce' | 'accept' | 'share' | 'avoid';
  readonly target?: readonly [likelihood: number, impact: number];
  /** Every time it was judged, oldest first. */
  readonly judged: readonly Judged[];
  readonly next: number;
  readonly closed?: readonly [on: number, reason: string];
  readonly actions?: readonly (readonly [title: string, who: Name, due: number])[];
}

const risks: readonly Risk[] = [
  {
    title: 'Our largest donor does not renew',
    category: 'Financial',
    description:
      'A family trust gives just under half of the grants budget, on a three-year agreement that ends in the summer. Without it we would have to close the Skills for Tomorrow Fund to new applications.',
    controls:
      'A meeting with their trustees every quarter. Six months of running costs held in reserve.',
    owner: MAEVE,
    target: [2, 4],
    judged: [
      [-400, 2, 5],
      [-300, 3, 5, 'Their director is leaving, and we do not know the new one yet.'],
      [-200, 3, 5],
      [-95, 4, 5, 'They have asked every group they fund to plan for less.'],
      [-20, 4, 5],
    ],
    next: 70,
    actions: [
      ['Send their new director the impact report', MAEVE, 12],
      ['Draw up a budget without their money', MAEVE, 40],
    ],
  },
  {
    title: 'A grant is spent on something other than what we funded',
    category: 'Financial',
    description:
      'We rely on reports to learn how a grant was spent. A group in difficulty may use a restricted grant to meet its running costs.',
    controls:
      'Reports with receipts for grants over £5,000. A visit to one group in five. Later instalments held back until a report is accepted.',
    owner: HANNAH,
    committee: true,
    target: [2, 3],
    judged: [
      [-400, 3, 4],
      [-300, 3, 4],
      [-200, 3, 3, 'Instalments now wait for a report.'],
      [-95, 2, 3],
      [-15, 2, 3],
    ],
    next: 75,
  },
  {
    title: 'Someone changes a payee’s bank details to steal a payment',
    category: 'Financial',
    description:
      'A convincing email asks us to update a group’s account just before an instalment is due.',
    controls:
      'New details are checked by phone on a number we already hold, by someone other than the person who entered them. Two people approve every payment run.',
    owner: HANNAH,
    target: [1, 5],
    judged: [
      [-400, 3, 5],
      [-300, 2, 5, 'Two approvers on every payment run from this month.'],
      [-200, 2, 5],
      [-95, 3, 5, 'A real attempt in October, caught by the phone check.'],
      [-12, 2, 5],
    ],
    next: 78,
    actions: [['Practise the phone check with new staff', HANNAH, 20]],
  },
  {
    title: 'Personal data from applications is lost or sent to the wrong person',
    category: 'Technology and data',
    description:
      'Applications hold names, addresses and sometimes health or family details of the people a project is for.',
    controls:
      'Everyone signs in with a second step. Files stay in Fairfold and are not emailed. Data is removed when its time is up.',
    owner: SAM,
    target: [2, 3],
    judged: [
      [-390, 4, 4],
      [-300, 3, 4, 'Spreadsheets of applicants moved off the shared drive.'],
      [-190, 3, 4],
      [-90, 2, 4],
      [-10, 2, 4],
    ],
    next: 80,
  },
  {
    title: 'A child or adult at risk is harmed at a project we fund',
    category: 'Safeguarding',
    description:
      'Many of the groups work with children or adults at risk, and most are run by volunteers.',
    controls:
      'We read the safeguarding policy of every group that works with children before an award. Visits ask about it. Concerns go to the safeguarding lead the same day.',
    owner: HANNAH,
    target: [1, 5],
    judged: [
      [-380, 2, 5],
      [-290, 2, 5],
      [-190, 2, 5],
      [-100, 2, 5],
    ],
    next: -9,
  },
  {
    title: 'Too few trustees with experience of the communities we fund',
    category: 'Governance',
    description:
      'All five trustees live in the town. None has run a small group, and two terms of office end within a year.',
    controls: 'A skills check each spring.',
    owner: MAEVE,
    target: [2, 2],
    judged: [
      [-370, 4, 3],
      [-280, 4, 3],
      [-180, 4, 3],
      [-85, 3, 3, 'Two people from funded groups came to the open evening.'],
    ],
    next: 18,
    actions: [['Ask funded groups to suggest new trustees', MAEVE, 30]],
  },
  {
    title: 'A member of staff who does a key job alone is away for months',
    category: 'People',
    description:
      'Payments, due diligence and data protection each rest on one person, with little written down.',
    controls: 'A second person can approve payments. Notes on how each job is done were started.',
    owner: MAEVE,
    target: [3, 2],
    judged: [
      [-360, 3, 4],
      [-270, 3, 4],
      [-170, 3, 4],
      [-80, 3, 3, 'Written notes now cover payments and due diligence.'],
    ],
    next: 14,
  },
  {
    title: 'Groups outside the town do not hear about our funds',
    category: 'Reputation',
    description:
      'Fewer than one application in six comes from the villages, though a third of people live there.',
    controls: 'Drop-in sessions in two village halls. A reminder before each round closes.',
    owner: CALLUM,
    committee: true,
    target: [2, 2],
    judged: [
      [-350, 4, 2],
      [-260, 4, 2],
      [-160, 3, 2],
      [-70, 3, 2],
    ],
    next: 22,
  },
  {
    title: 'A decision is challenged as unfair',
    category: 'Legal and regulatory',
    description:
      'A group that was turned down says a reviewer knew the applicant, or that we did not follow our own criteria.',
    controls:
      'Two reviewers score every application. Interests are declared each year and checked before reviews are shared out. Feedback goes to everyone we turn down.',
    owner: CALLUM,
    committee: true,
    target: [2, 2],
    judged: [
      [-340, 3, 3],
      [-250, 3, 3],
      [-150, 2, 3, 'Reviewers’ interests are now checked before they are asked.'],
      [-60, 2, 3],
    ],
    next: 30,
  },
  {
    title: 'The office cannot be used for a week or more',
    category: 'Operational',
    description: 'The ground floor flooded in 2019, and the boiler is at the end of its life.',
    controls: 'Everyone has a laptop and can work from home. The post is scanned each morning.',
    owner: IMOGEN,
    response: 'accept',
    judged: [
      [-330, 2, 2],
      [-150, 2, 2],
    ],
    next: 60,
  },
  {
    title: 'Our insurance does not cover a claim',
    category: 'Legal and regulatory',
    description: 'The policy was last compared with what we do before we started visiting groups.',
    controls: 'Renewed each April through a broker.',
    response: 'share',
    target: [1, 3],
    judged: [[-45, 2, 4]],
    next: 45,
  },
  {
    title: 'A funded group closes before its project is finished',
    category: 'Operational',
    description: 'Rents and energy costs have gone up faster than most groups’ income.',
    controls: 'Accounts read before every award. Grants above £5,000 paid in instalments.',
    owner: HANNAH,
    committee: true,
    target: [3, 2],
    judged: [
      [-310, 3, 3],
      [-220, 4, 3, 'Two groups asked for more time in the same month.'],
      [-130, 4, 3],
      [-40, 4, 3],
    ],
    next: 50,
  },
  {
    title: 'Moving to a new grants system loses records',
    category: 'Technology and data',
    description: 'Six years of grants had to come across from spreadsheets.',
    controls: 'A trial run, then a check of every award against the accounts.',
    owner: IMOGEN,
    judged: [
      [-420, 3, 4],
      [-330, 3, 3],
      [-240, 1, 3, 'Every award matches the accounts.'],
    ],
    next: -150,
    closed: [-230, 'The move is finished and the old spreadsheets are archived.'],
  },
];

interface Policy {
  readonly title: string;
  readonly summary: string;
  readonly category: string;
  readonly owner?: Name;
  readonly months: number;
  readonly next?: number;
  readonly staff?: false;
  readonly trustees?: true;
  /** Approved versions, oldest first; `decision` names one on the register. */
  readonly versions: readonly {
    readonly on: number;
    readonly body: string;
    readonly change?: string;
    readonly decision?: string;
  }[];
  readonly draft?: { readonly body: string; readonly change?: string };
  /** Who has not read the version in force yet. */
  readonly unread?: readonly Name[];
}

const RESERVES =
  'Why we hold reserves\n\nWe hold money back so that we can keep the promises we make to the groups we fund, even if our own income falls.\n\nHow much\n\nWe aim to hold six months of running costs. The treasurer reports the level to every board meeting.\n\nIf reserves fall below three months\n\nWe do not open a new round until the board has agreed how to rebuild them.\n\nIf reserves rise above nine months\n\nThe board decides within two meetings what to spend them on.';

const INTERESTS =
  'What to declare\n\nTell us about any job, trusteeship, relationship, membership or money that a fair-minded person might think could sway you. If you are not sure, declare it.\n\nWhen\n\nWhen you join, whenever something changes, and once a year when we ask you to confirm it.\n\nWhat happens next\n\nYou take no part in assessing, discussing or voting on an application from a group you have an interest in. The minutes say that you left the room.\n\nThe register\n\nThe administrator keeps the register. Trustees’ interests are published on request.';

const SAFEGUARDING =
  'Our promise\n\nEveryone who comes into contact with us, or with a project we fund, should be safe.\n\nIf you are worried about someone\n\nIf anyone is in danger now, ring 999. Otherwise tell the safeguarding lead the same day. Do not look into it yourself, and do not promise to keep it secret.\n\nThe groups we fund\n\nA group that works with children or adults at risk sends us its own policy before we make an award. We read it, and we ask about it when we visit.\n\nTraining\n\nEveryone on the team does safeguarding training in their first month and every two years after that.';

const policies: readonly Policy[] = [
  {
    title: 'Safeguarding',
    summary: 'What to do if you are worried about someone, and what we ask of the groups we fund.',
    category: 'Safeguarding',
    owner: HANNAH,
    months: 12,
    trustees: true,
    versions: [
      { on: -700, body: SAFEGUARDING.replace('every two years', 'every three years') },
      {
        on: -330,
        body: SAFEGUARDING,
        change: 'Training is now every two years instead of every three.',
      },
    ],
    draft: {
      body: `${SAFEGUARDING}\n\nVisits\n\nNobody visits a project that works with children alone.`,
      change: 'Adds a rule about visits.',
    },
  },
  {
    title: 'Reserves',
    summary: 'How much money we hold back, and what we do if it falls too low.',
    category: 'Finance',
    owner: MAEVE,
    months: 12,
    staff: false,
    trustees: true,
    versions: [
      {
        on: -75,
        body: RESERVES,
        change: 'The target is now six months of running costs. It was four.',
        decision: 'Reserves policy',
      },
    ],
  },
  {
    title: 'Conflicts of interest',
    summary: 'What to declare, when, and what happens once you have.',
    category: 'Governance',
    owner: MAEVE,
    months: 12,
    trustees: true,
    versions: [
      { on: -640, body: INTERESTS },
      {
        on: -150,
        body: INTERESTS,
        change:
          'Reviewers are covered as well as trustees, and everyone confirms their interests once a year.',
      },
    ],
    unread: [GRACE],
  },
  {
    title: 'Data protection',
    summary: 'How we look after the personal details that applicants and grantees give us.',
    category: 'Data protection',
    owner: SAM,
    months: 12,
    versions: [
      {
        on: -345,
        body: 'What we collect\n\nOnly what we need to decide on an application, pay a grant and learn what it did.\n\nWho sees it\n\nOnly people whose job needs it. Do not download or email files that name people.\n\nHow long we keep it\n\nSix years after a grant ends, and one year for an application we did not fund.\n\nIf something goes wrong\n\nTell the data protection lead straight away, however small it seems. We may have only 72 hours to report it.',
      },
    ],
    next: 20,
  },
  {
    title: 'Expenses',
    summary: 'What you can claim, how much, and by when.',
    category: 'Finance',
    owner: MAEVE,
    months: 24,
    versions: [
      {
        on: -480,
        body: 'What you can claim\n\nTravel by the cheapest sensible route, and meals when you are away for more than five hours.\n\nHow\n\nSend receipts within a month. Your manager approves each claim. Nobody approves their own.',
      },
    ],
  },
  {
    title: 'Grant making',
    summary: 'How we choose what to fund, who decides, and how we tell people.',
    category: 'Grant making',
    owner: CALLUM,
    months: 12,
    trustees: true,
    versions: [
      {
        on: -300,
        body: 'What we fund\n\nWork that helps people in Hollinsea and the villages around it. We publish what each fund is for before it opens.\n\nWho decides\n\nThe programme team recommends and the grants committee decides, within the limits the board has set. A computer never decides.\n\nTelling people\n\nWe tell everyone who applies the result and the reasons for it.',
      },
    ],
    unread: [IMOGEN, SAM],
  },
  {
    title: 'Working alone and visiting groups',
    summary: 'How we keep each other safe on visits and when the office is quiet.',
    category: 'Health and safety',
    owner: HANNAH,
    months: 12,
    versions: [
      {
        on: -210,
        body: 'Before a visit\n\nPut it in the shared calendar with the address and when you expect to finish.\n\nAfterwards\n\nMessage a colleague when you leave. If they have not heard within an hour of the time you gave, they ring you and then your emergency contact.',
      },
    ],
    unread: [CALLUM],
  },
  {
    title: 'Complaints',
    summary: 'How to complain about us, and how quickly we answer.',
    category: 'Governance',
    owner: MAEVE,
    months: 24,
    versions: [
      {
        on: -400,
        body: 'We say that we have your complaint within three working days and answer it within twenty. If you are not happy with the answer, a trustee looks at it again.',
      },
    ],
  },
  {
    title: 'Using artificial intelligence at work',
    summary: 'Which tools we may use, for what, and what must never go into them.',
    category: 'Data protection',
    owner: SAM,
    months: 6,
    versions: [],
    draft: {
      body: 'Never put personal details, or an application, into a tool the foundation has not approved.\n\nA person reads and stands behind everything we publish or send.\n\nNo tool scores an application or suggests a decision.',
    },
  },
];

interface Incident {
  readonly title: string;
  readonly kind: string;
  readonly severity: 1 | 2 | 3 | 4;
  readonly on: number;
  readonly reported?: number;
  readonly description: string;
  readonly done?: string;
  readonly lessons?: string;
  readonly owner?: Name;
  readonly risk?: string;
  readonly closed?: number;
  readonly told?: readonly (readonly [who: string, on: number, reference: string])[];
  readonly actions?: readonly (readonly [title: string, who: Name, due: number])[];
}

const incidents: readonly Incident[] = [
  {
    title: 'Email asking us to change a payee’s bank details was false',
    kind: 'Fraud or theft',
    severity: 3,
    on: -78,
    description:
      'An email that looked as if it came from a grantee asked us to pay the next instalment into a new account. The address had one letter different.',
    done: 'We rang the group on the number we hold, and they had not sent it. Nothing was paid. We warned the other groups due a payment that month.',
    lessons: 'The phone check works. New staff should practise it before they enter bank details.',
    owner: HANNAH,
    risk: 'Someone changes a payee’s bank details to steal a payment',
    closed: -64,
    told: [
      ['The national fraud reporting centre', -77, 'DEMO-20417'],
      ['Our bank', -78, ''],
    ],
  },
  {
    title: 'Letter with an applicant’s address sent to another group',
    kind: 'Data breach',
    severity: 2,
    on: -9,
    reported: -8,
    description:
      'Two decision letters were put in each other’s envelopes. Each group saw the name and address of the other’s contact.',
    done: 'Both groups have been told, and one letter is back with us.',
    owner: SAM,
    risk: 'Personal data from applications is lost or sent to the wrong person',
    actions: [
      ['Get the second letter back', SAM, 4],
      ['Decide whether the regulator needs to know', SAM, -2],
    ],
  },
  {
    title: 'Funded group’s van damaged with our equipment inside',
    kind: 'Loss of money or property',
    severity: 2,
    on: -4,
    reported: -3,
    description:
      'Twelve loan laptops were in a van that was broken into overnight. The group thinks five are missing.',
    owner: CALLUM,
  },
  {
    title: 'Visitor slipped on the office stairs',
    kind: 'Health and safety',
    severity: 1,
    on: -130,
    description: 'A visitor slipped on a wet step and bruised a hand. They did not need treatment.',
    done: 'A mat and a second handrail were fitted within the week.',
    lessons: 'Check the entrance whenever it rains.',
    owner: IMOGEN,
    closed: -120,
  },
  {
    title: 'Online application form down on closing day',
    kind: 'Service failure',
    severity: 3,
    on: -170,
    description:
      'The form could not be reached for three hours on the day a round closed. Eleven groups had drafts open.',
    done: 'We kept the round open for two more days and wrote to everyone with a draft.',
    lessons: 'Never close a round on a Friday.',
    owner: CALLUM,
    closed: -160,
  },
  {
    title: 'Complaint that feedback was too short to use',
    kind: 'Complaint',
    severity: 1,
    on: -215,
    description: 'A group that was turned down said one line of feedback did not help them.',
    done: 'We rang them, talked it through and sent fuller notes.',
    owner: CALLUM,
    closed: -205,
  },
  {
    title: 'Grant report claimed for a purchase that was not made',
    kind: 'Fraud or theft',
    severity: 3,
    on: -290,
    reported: -276,
    description:
      'A receipt sent with a report had been altered. The group’s treasurer had stepped down some months before.',
    done: 'The group paid back £640 and has a new treasurer. We hold the last instalment until its next report.',
    lessons: 'Ask who the treasurer is with every report.',
    owner: HANNAH,
    risk: 'A grant is spent on something other than what we funded',
    closed: -240,
    told: [['The charity regulator', -270, 'DEMO-7731']],
  },
  {
    title: 'Spreadsheet of applicants found on an old shared drive',
    kind: 'Data breach',
    severity: 2,
    on: -420,
    description: 'A list of 60 applicants from 2021 was still open to everyone on the team.',
    done: 'It was deleted, and the drive was searched for others.',
    lessons: 'Nothing about applicants is kept outside the grants system.',
    owner: SAM,
    closed: -410,
  },
  {
    title: 'Laptop left on a train',
    kind: 'Loss of money or property',
    severity: 1,
    on: -510,
    description: 'A work laptop was left on the evening train. It was locked and encrypted.',
    done: 'It was wiped from the office the same evening, and handed in two days later.',
    lessons: 'None: what we had in place did its job.',
    owner: IMOGEN,
    closed: -506,
  },
];

/** The rows of the group, person or decision found by name, or an error naming it. */
async function named(writer: PartWriter, sql: string, name: string): Promise<string> {
  const { rows } = await writer.client.query<{ id: string }>(sql, [writer.tenantId, name]);
  const id = rows[0]?.id;
  if (id === undefined) throw new Error(`The demo funder has no ${name}.`);
  return id;
}

const personOf = (writer: PartWriter, [given, family]: Name) =>
  named(
    writer,
    `SELECT id FROM party.person
      WHERE tenant_id = $1 AND given_name || ' ' || family_name = $2 ORDER BY id LIMIT 1`,
    `${given} ${family}`,
  );

async function addTask(
  writer: PartWriter,
  link: Readonly<Record<string, string>>,
  table: string,
  [title, who, due]: readonly [string, Name, number],
) {
  const { insert, tenantId } = writer;
  const by = staffMember(writer, MAEVE);
  const taskId = await insert('app.task', {
    tenant_id: tenantId,
    title,
    detail: '',
    status: 'open',
    assignee_id: staffMember(writer, who),
    due_on: day(due),
    created_by: by,
    updated_by: by,
  });
  await insert(table, { tenant_id: tenantId, task_id: taskId, ...link });
}

async function writeRisks(
  writer: PartWriter,
  boards: { board: string; committee: string },
): Promise<ReadonlyMap<string, string>> {
  const { insert, tenantId } = writer;
  const admin = staffMember(writer, MAEVE);
  const ids = new Map<string, string>();
  for (const risk of risks) {
    const [first, last] = [risk.judged[0], risk.judged.at(-1)];
    if (first === undefined || last === undefined) continue;
    const owner = risk.owner === undefined ? null : staffMember(writer, risk.owner);
    const riskId = await insert('governance.risk', {
      tenant_id: tenantId,
      title: risk.title,
      description: risk.description,
      category: risk.category,
      owner_id: owner,
      board_id: risk.committee === true ? boards.committee : boards.board,
      response: risk.response ?? 'reduce',
      controls: risk.controls,
      likelihood: last[1],
      impact: last[2],
      target_likelihood: risk.target?.[0] ?? null,
      target_impact: risk.target?.[1] ?? null,
      identified_on: day(first[0]),
      next_review_on: day(risk.next),
      closed_on: risk.closed === undefined ? null : day(risk.closed[0]),
      closed_reason: risk.closed?.[1] ?? '',
      created_at: at(first[0]),
      created_by: admin,
      updated_at: at(risk.closed?.[0] ?? last[0]),
      updated_by: owner ?? admin,
    });
    ids.set(risk.title, riskId);
    for (const [on, likelihood, impact, note] of risk.judged) {
      await insert('governance.risk_rating', {
        tenant_id: tenantId,
        risk_id: riskId,
        rated_on: day(on),
        likelihood,
        impact,
        note: note ?? '',
        created_at: at(on),
        rated_by: owner ?? admin,
      });
    }
    for (const action of risk.actions ?? []) {
      await addTask(writer, { risk_id: riskId }, 'governance.risk_task', action);
    }
  }
  return ids;
}

async function writePolicies(writer: PartWriter, boardId: string): Promise<void> {
  const { insert, tenant, tenantId } = writer;
  const admin = staffMember(writer, MAEVE);
  for (const policy of policies) {
    const latest = policy.versions.at(-1);
    const first = policy.versions[0]?.on ?? -6;
    const by = { created_by: admin, updated_by: admin };
    const policyId = await insert('governance.policy', {
      tenant_id: tenantId,
      title: policy.title,
      summary: policy.summary,
      category: policy.category,
      owner_id: policy.owner === undefined ? null : staffMember(writer, policy.owner),
      board_id: boardId,
      review_months: policy.months,
      next_review_on:
        latest === undefined
          ? null
          : day(policy.next ?? latest.on + Math.round(policy.months * 30.4)),
      staff_read: policy.staff ?? true,
      trustees_read: policy.trustees ?? false,
      created_at: at(first - 14),
      updated_at: at(latest?.on ?? -6),
      ...by,
    });
    for (const [index, version] of policy.versions.entries()) {
      const versionId = await insert('governance.policy_version', {
        tenant_id: tenantId,
        policy_id: policyId,
        number: index + 1,
        body: version.body,
        change_note: version.change ?? '',
        approved_at: at(version.on + 1),
        approved_by: admin,
        approved_on: day(version.on),
        effective_on: day(version.on),
        decision_id:
          version.decision === undefined
            ? null
            : await named(
                writer,
                `SELECT id FROM governance.decision_record WHERE tenant_id = $1 AND title = $2 LIMIT 1`,
                version.decision,
              ),
        created_at: at(version.on - 10),
        updated_at: at(version.on + 1),
        ...by,
      });
      if (policy.staff === false) continue;
      const unread = version === latest ? (policy.unread ?? []) : [];
      const readers = tenant.staff.filter(
        ([given, family]) => !unread.some(([g, f]) => g === given && f === family),
      );
      for (const [reader, [given, family]] of readers.entries()) {
        await insert('governance.policy_reading', {
          tenant_id: tenantId,
          policy_version_id: versionId,
          membership_id: staffMember(writer, [given, family]),
          created_at: at(version.on + 2 + reader),
        });
      }
    }
    if (policy.draft !== undefined) {
      await insert('governance.policy_version', {
        tenant_id: tenantId,
        policy_id: policyId,
        number: policy.versions.length + 1,
        body: policy.draft.body,
        change_note: policy.draft.change ?? '',
        created_at: at(-6),
        updated_at: at(-3),
        ...by,
      });
    }
  }
}

async function writeIncidents(
  writer: PartWriter,
  riskIds: ReadonlyMap<string, string>,
): Promise<void> {
  const { insert, tenantId } = writer;
  const admin = staffMember(writer, MAEVE);
  for (const incident of incidents) {
    const reported = incident.reported ?? incident.on;
    const by = incident.owner === undefined ? admin : staffMember(writer, incident.owner);
    const incidentId = await insert('governance.incident', {
      tenant_id: tenantId,
      title: incident.title,
      kind: incident.kind,
      severity: incident.severity,
      happened_on: day(incident.on),
      reported_on: day(reported),
      description: incident.description,
      done: incident.done ?? '',
      lessons: incident.lessons ?? '',
      owner_id: by,
      risk_id: incident.risk === undefined ? null : (riskIds.get(incident.risk) ?? null),
      closed_on: incident.closed === undefined ? null : day(incident.closed),
      created_at: at(reported),
      created_by: admin,
      updated_at: at(incident.closed ?? reported),
      updated_by: by,
    });
    for (const [told, on, reference] of incident.told ?? []) {
      await insert('governance.incident_notice', {
        tenant_id: tenantId,
        incident_id: incidentId,
        told,
        told_on: day(on),
        reference,
        created_at: at(on),
        created_by: by,
      });
    }
    for (const action of incident.actions ?? []) {
      await addTask(writer, { incident_id: incidentId }, 'governance.incident_task', action);
    }
  }
}

/** The chair's account, and an invitation each for two other trustees. */
async function writeTrustees(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const admin = staffMember(writer, MAEVE);
  const by = { created_by: admin, updated_by: admin };
  const invite = async (name: Name, on: number, days = 14) =>
    insert('governance.trustee_access', {
      tenant_id: tenantId,
      person_id: await personOf(writer, name),
      email: personEmail(tenant, 'board', name),
      token_hash: createHash('sha256').update(randomBytes(32)).digest('hex'),
      expires_at: at(on + days),
      created_at: at(on),
      updated_at: at(on),
      ...by,
    });

  const chair = await personOf(writer, TRUSTEE);
  // A persona signs in without a password, so the account holds none.
  const userId = await insert('auth.user', {
    name: TRUSTEE.join(' '),
    email: personEmail(tenant, 'board', TRUSTEE),
    email_verified: true,
  });
  const membership = await insert('app.membership', {
    tenant_id: tenantId,
    user_id: userId,
    roles: ['trustee'],
  });
  await client.query('UPDATE party.person SET user_id = $2 WHERE id = $1', [chair, userId]);
  const accessId = await invite(TRUSTEE, -160);
  await client.query(
    `UPDATE governance.trustee_access
        SET status = 'active', membership_id = $2, accepted_at = $3,
            email = NULL, token_hash = NULL, expires_at = NULL
      WHERE id = $1`,
    [accessId, membership, at(-158)],
  );
  await invite(['Kofi', 'Adjei'], -3);
  await invite(['Walter', 'Dunmore'], -40);

  // The chair confirmed over a year ago, so she is asked to look again.
  for (const [name, on] of [
    [TRUSTEE, -380],
    [['Beatriz', 'Lowther'], -120],
    [['Shirin', 'Kazemi'], -118],
  ] as const) {
    await insert('governance.interest_confirmation', {
      tenant_id: tenantId,
      person_id: await personOf(writer, name),
      confirmed_on: day(on),
      created_at: at(on),
      confirmed_by: admin,
    });
  }
  await insert('governance.declared_interest', {
    tenant_id: tenantId,
    person_id: chair,
    nature: 'Trusteeship',
    summary: 'Trustee of the town’s sailing club, which hires its hall to groups we fund.',
    declared_on: day(-900),
    created_at: at(-900),
    updated_at: at(-900),
    ...by,
  });

  // An assessor's interest in a group she has not been asked to score.
  const { rows } = await client.query<{ organisation: string; name: string }>(
    `SELECT o.id AS organisation, o.name
       FROM grants.application a
       JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
      WHERE a.tenant_id = $1 AND a.status = 'submitted'
        AND EXISTS (
          SELECT 1 FROM grants.reviewer v
           WHERE v.tenant_id = a.tenant_id AND v.round_id = a.round_id AND v.membership_id = $2)
        AND NOT EXISTS (
          SELECT 1 FROM grants.assignment r
           WHERE r.tenant_id = a.tenant_id AND r.application_id = a.id
             AND r.reviewer_membership_id = $2)
      ORDER BY o.name, a.id LIMIT 1`,
    [tenantId, staffMember(writer, GRACE)],
  );
  const group = rows[0];
  if (group === undefined) return;
  await insert('governance.declared_interest', {
    tenant_id: tenantId,
    person_id: await personOf(writer, GRACE),
    organisation_id: group.organisation,
    nature: 'Family',
    summary: `My sister volunteers at ${group.name} and helped to write its application.`,
    declared_on: day(-90),
    created_at: at(-90),
    updated_at: at(-90),
    ...by,
  });
}

const SHIRIN = ['Shirin', 'Kazemi'] as const;
const KOFI = ['Kofi', 'Adjei'] as const;
const BEATRIZ = ['Beatriz', 'Lowther'] as const;

/** What the board is asked to decide between its meetings (ADR 0091). */
async function writeProposals(writer: PartWriter, boardId: string): Promise<void> {
  const { client, insert, tenantId } = writer;
  const admin = staffMember(writer, MAEVE);
  const by = { created_by: admin, updated_by: admin };
  const ask = async (
    title: string,
    body: string,
    [asked, closes]: readonly [asked: number, closes: number],
    answers: readonly (readonly [name: Name, choice: 'for' | 'against', on: number])[],
    comments: readonly (readonly [name: Name | null, body: string, on: number])[],
  ) => {
    const proposalId = await insert('governance.proposal', {
      tenant_id: tenantId,
      board_id: boardId,
      title,
      body,
      closes_on: day(closes),
      created_at: at(asked),
      updated_at: at(asked),
      ...by,
    });
    for (const [name, choice, on] of answers) {
      await insert('governance.proposal_answer', {
        tenant_id: tenantId,
        proposal_id: proposalId,
        person_id: await personOf(writer, name),
        choice,
        created_at: at(on),
        updated_at: at(on),
      });
    }
    for (const [name, text, on] of comments) {
      await insert('governance.proposal_comment', {
        tenant_id: tenantId,
        proposal_id: proposalId,
        person_id: name === null ? null : await personOf(writer, name),
        body: text,
        created_at: at(on),
        created_by: admin,
      });
    }
    return proposalId;
  };

  await ask(
    'Move £6,000 to the Digital Inclusion Fund',
    'The Digital Inclusion Fund has more good applications than money, and the next board meeting is after its awards are due.\n\nWe ask you to move £6,000 from the unspent part of the Young Makers Fund, which has no round open. That would pay for two more groups on the shortlist.\n\nIf you agree, we will tell the groups this month. If not, we will bring it to the winter meeting and those two groups will wait.',
    [-3, 5],
    [
      [SHIRIN, 'for', -2],
      [BEATRIZ, 'for', -1],
    ],
    [
      [SHIRIN, 'Does this leave enough to open the Young Makers Fund in the spring?', -2],
      [null, 'Yes. It leaves £34,000, and the first round needs £30,000.', -2],
    ],
  );

  const settled = await ask(
    'Renew the insurance with the same insurer',
    'Our insurance runs out before the next meeting. The broker compared four insurers and the one we have is the cheapest for the same cover, at £2,140 for the year.\n\nWe ask you to agree to renew it.',
    [-46, -38],
    [
      [TRUSTEE, 'for', -45],
      [KOFI, 'for', -44],
      [SHIRIN, 'for', -44],
      [BEATRIZ, 'for', -40],
    ],
    [[KOFI, 'The excess has gone up by £100, which I am content with.', -44]],
  );
  const decisionId = await insert('governance.decision_record', {
    tenant_id: tenantId,
    board_id: boardId,
    meeting_id: null,
    title: 'Renew the insurance with the same insurer',
    body: 'To renew the insurance with the same insurer, at £2,140 for the year.',
    outcome: 'Approved',
    decided_on: day(-38),
    votes_for: 4,
    votes_against: 0,
    votes_abstained: 0,
    created_at: at(-38),
    updated_at: at(-38),
    ...by,
  });
  for (const name of [TRUSTEE, KOFI, SHIRIN, BEATRIZ]) {
    await insert('governance.vote', {
      tenant_id: tenantId,
      decision_id: decisionId,
      person_id: await personOf(writer, name),
      choice: 'for',
      created_at: at(-38),
    });
  }
  await client.query(
    `UPDATE governance.proposal SET status = 'decided', decision_id = $2, updated_at = $3
      WHERE id = $1`,
    [settled, decisionId, at(-38)],
  );
}

/** What the board asks about the papers for its next meeting. */
async function writeMeetingComments(writer: PartWriter): Promise<void> {
  const meetingId = await named(
    writer,
    'SELECT id FROM governance.meeting WHERE tenant_id = $1 AND title = $2',
    'Winter board meeting',
  );
  const admin = staffMember(writer, MAEVE);
  const said: readonly (readonly [name: Name | null, body: string, on: number])[] = [
    [
      KOFI,
      'Can we see how many groups asked about the Young Makers Fund this year before we decide on the spring round?',
      -4,
    ],
    [null, 'Yes. There were 11, and I will add who they were to the notes on that item.', -3],
    [BEATRIZ, 'I volunteer with one of them, so I will take no part in that item.', -1],
  ];
  for (const [name, body, on] of said) {
    await writer.insert('governance.meeting_comment', {
      tenant_id: writer.tenantId,
      meeting_id: meetingId,
      person_id: name === null ? null : await personOf(writer, name),
      body,
      created_at: at(on),
      created_by: admin,
    });
  }
}

/** Run after writeTools(), whose groups, trustees and decisions these rows name. */
export async function writeRegisters(writer: PartWriter): Promise<void> {
  await backdated(
    writer.client,
    [
      ...[
        'risk',
        'risk_rating',
        'policy',
        'policy_version',
        'policy_reading',
        'incident',
        'incident_notice',
        'interest_confirmation',
        'trustee_access',
        'declared_interest',
        'proposal',
        'proposal_answer',
        'proposal_comment',
        'meeting_comment',
        'decision_record',
        'vote',
      ].map((table) => [`governance.${table}`, 'set_created_at'] as const),
      ...[
        'risk',
        'policy',
        'policy_version',
        'incident',
        'trustee_access',
        'proposal',
        'proposal_answer',
      ].map((table) => [`governance.${table}`, 'set_updated_at'] as const),
      // Seeded invitations keep the day they were sent, and run out on time.
      ['governance.trustee_access', 'stamp_trustee_access'],
    ],
    async () => {
      const group = (name: string) =>
        named(writer, 'SELECT id FROM governance.board WHERE tenant_id = $1 AND name = $2', name);
      const boards = {
        board: await group('Board of trustees'),
        committee: await group('Grants committee'),
      };
      const riskIds = await writeRisks(writer, boards);
      await writePolicies(writer, boards.board);
      await writeIncidents(writer, riskIds);
      await writeTrustees(writer);
      await writeProposals(writer, boards.board);
      await writeMeetingComments(writer);
    },
  );
}
