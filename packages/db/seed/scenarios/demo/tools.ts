// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's rows in the four newest tools (ADR 0051), so each opens
// on something to read instead of an empty page:
//
//   Governance      a board of trustees and its grants committee, who sits
//                   on each, meetings held and planned with their agendas,
//                   decisions and votes, two declared interests, and who may
//                   approve what.
//   Communications  the applicants who agreed to hear about future funding,
//                   a mailing sent to them and one still in draft.
//   Integrations    one API client in use and one revoked, and a paused
//                   webhook on the one in use with a fortnight of its
//                   delivery log.
//   Payments        the instalments of released awards that fall due in the
//                   next few weeks, sent to Payments and waiting to be paid.
//
// Nothing here needs a key the seed never holds. Bank details are sealed, so
// bank.ts writes them only with the demo's own secret; an API client's
// secret is random and shown to no one, and the webhook is paused, has no
// signing secret and names a reserved example.org address, so the demo calls
// no outside address.
// Every date is counted from the day the seed runs, and every name is
// invented.

import { randomBytes, randomUUID } from 'node:crypto';

import { addPerson, personEmail, type PartWriter } from '../wave1/write.ts';
import { backdated, OFFICER } from './desk.ts';

const DAY = 86_400_000;
const MINUTE = 60_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);
const dateFromNow = (days: number) => daysFromNow(days).toISOString().slice(0, 10);

/** The privacy notice the portal's consent page names. */
const PRIVACY_NOTICE_VERSION = '1.0';

type Name = readonly [given: string, family: string];

const AILEEN: Name = ['Aileen', 'Forsyth'];
const KOFI: Name = ['Kofi', 'Adjei'];
const SHIRIN: Name = ['Shirin', 'Kazemi'];
const WALTER: Name = ['Walter', 'Dunmore'];
const BEATRIZ: Name = ['Beatriz', 'Lowther'];

const key = ([given, family]: Name) => `${given} ${family}`;

interface Decision {
  readonly title: string;
  readonly body: string;
  readonly outcome: string;
  /** For, against and abstained, where the group counted hands. */
  readonly count?: readonly [number, number, number];
  /** Who voted and how, where the minutes name them. */
  readonly votes?: readonly (readonly [Name, 'for' | 'against' | 'abstained' | 'recused'])[];
}

interface Meeting {
  readonly title: string;
  /** Days from seeding. */
  readonly on: number;
  readonly location: string;
  readonly agenda: readonly (readonly [title: string, notes?: string])[];
  readonly minutes?: string;
  /** Days from seeding the minutes were approved, if they were. */
  readonly approved?: number;
  readonly decisions?: readonly Decision[];
}

interface Group {
  readonly name: string;
  readonly kind: string;
  readonly description: string;
  readonly quorum: number;
  readonly members: readonly (readonly [Name, role: string, started: number])[];
  readonly meetings: readonly Meeting[];
}

const trustees: Group = {
  name: 'Board of trustees',
  kind: 'Board',
  description:
    'The foundation’s trustees. They set the grants budget, agree policy and decide the largest awards.',
  quorum: 3,
  members: [
    [AILEEN, 'Chair', -1_460],
    [KOFI, 'Treasurer', -1_095],
    [SHIRIN, 'Member', -900],
    [WALTER, 'Member', -640],
    [BEATRIZ, 'Member', -410],
  ],
  meetings: [
    {
      title: 'Autumn board meeting',
      on: -75,
      location: 'Hollinsea Town Hall, committee room 2',
      agenda: [
        ['Apologies and declarations of interest'],
        ['Minutes of the summer meeting'],
        ['Grants budget for the year ahead', 'Paper from the treasurer.'],
        ['Reserves policy', 'Second reading, with the auditor’s comments.'],
        ['Any other business'],
      ],
      minutes:
        'All five trustees were present. No new interests were declared.\n\nThe minutes of the summer meeting were agreed.\n\nThe treasurer took the board through the grants budget. Trustees asked that the Skills for Tomorrow Fund keeps a second round in the year, and agreed the budget as proposed.\n\nThe reserves policy was agreed at second reading, with the target held at six months of running costs.\n\nThere was no other business.',
      approved: -68,
      decisions: [
        {
          title: 'Grants budget for the year ahead',
          body: 'To set the grants budget at £260,000 across the three funds, as the treasurer’s paper proposes.',
          outcome: 'Approved',
          count: [5, 0, 0],
        },
        {
          title: 'Reserves policy',
          body: 'To adopt the reserves policy, holding six months of running costs in reserve.',
          outcome: 'Approved',
          count: [4, 0, 1],
        },
      ],
    },
    {
      title: 'Winter board meeting',
      on: 24,
      location: 'Hollinsea Town Hall, committee room 2',
      agenda: [
        ['Apologies and declarations of interest'],
        ['Minutes of the autumn meeting'],
        [
          'Report from the grants committee',
          'The Winter 2026 round of the Skills for Tomorrow Fund.',
        ],
        ['Young Makers Fund', 'Whether to open the first round in the spring.'],
        ['Any other business'],
      ],
    },
  ],
};

const committee: Group = {
  name: 'Grants committee',
  kind: 'Committee',
  description:
    'Three trustees who read the shortlist for each round and decide awards within the limit the board has set.',
  quorum: 2,
  members: [
    [SHIRIN, 'Chair', -640],
    [WALTER, 'Member', -640],
    [BEATRIZ, 'Member', -410],
  ],
  meetings: [
    {
      title: 'Digital Inclusion Fund: Early 2026 awards',
      on: -224,
      location: 'By video call',
      agenda: [
        ['Declarations of interest'],
        [
          'Shortlist for the Early 2026 round',
          'Four applications recommended by the programme team.',
        ],
      ],
      minutes:
        'All three members were present. One member declared an interest in an application on the shortlist, took no part in the discussion of the round and did not vote.\n\nThe committee read the four applications the programme team recommended and the reviewers’ scores for each, and agreed to fund all four.',
      approved: -210,
      decisions: [
        {
          title: 'Awards for the Early 2026 round',
          body: 'To fund the four applications the programme team recommended from the Early 2026 round of the Digital Inclusion Fund.',
          outcome: 'Approved',
          votes: [
            [SHIRIN, 'for'],
            [WALTER, 'for'],
            [BEATRIZ, 'recused'],
          ],
        },
      ],
    },
    {
      title: 'Skills for Tomorrow Fund: planning the Winter 2026 round',
      on: -12,
      location: 'Foundation office',
      agenda: [
        ['Declarations of interest'],
        [
          'How the round is going',
          'Applications so far, and who has not applied that we hoped would.',
        ],
        ['Dates for the shortlist meeting'],
      ],
      minutes:
        'All three members were present. No interests were declared.\n\nThe programme team reported on applications so far. The committee asked for a reminder to go to groups in the villages before the round closes.\n\nThe shortlist meeting will be held in the fortnight after the round closes.',
      decisions: [
        {
          title: 'Reminder before the round closes',
          body: 'To ask the programme team to send a reminder to groups in the villages a fortnight before the round closes.',
          outcome: 'Agreed',
        },
      ],
    },
  ],
};

/** Who declared what, when, and the day it ended if it has. */
const interests: readonly (readonly [
  Name,
  nature: string,
  summary: string,
  on: number,
  ended?: number,
])[] = [
  [
    BEATRIZ,
    'Volunteer',
    'Volunteers at the Saturday repair café run by Hollinsea Men’s Shed, which applies to the Digital Inclusion Fund.',
    -400,
  ],
  [
    KOFI,
    'Employment',
    'Works for the credit union that several of the groups the foundation funds bank with.',
    -1_090,
  ],
  [
    WALTER,
    'Family',
    'A close relative was a paid youth worker at a group that applied to the foundation.',
    -600,
    -200,
  ],
];

async function writeGovernance(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  const by = { created_by: admin, updated_by: admin };

  const people = new Map<string, string>();
  for (const name of [AILEEN, KOFI, SHIRIN, WALTER, BEATRIZ]) {
    people.set(key(name), await addPerson(writer, name, personEmail(tenant, 'board', name)));
  }
  const person = (name: Name) => {
    const id = people.get(key(name));
    if (id === undefined) throw new Error(`The demo funder has no trustee ${key(name)}.`);
    return id;
  };

  const boards = new Map<string, string>();
  await backdated(
    client,
    [
      ['governance.board', 'set_created_at'],
      ['governance.board_member', 'set_created_at'],
      ['governance.meeting', 'set_created_at'],
      ['governance.agenda_item', 'set_created_at'],
      ['governance.decision_record', 'set_created_at'],
      ['governance.vote', 'set_created_at'],
      ['governance.declared_interest', 'set_created_at'],
      ['governance.delegation_rule', 'set_created_at'],
      // A seeded approval keeps the day it was given.
      ['governance.meeting', 'keep_approved'],
    ],
    async () => {
      for (const group of [trustees, committee]) {
        const founded = daysFromNow(Math.min(...group.members.map(([, , started]) => started)));
        const boardId = await insert('governance.board', {
          tenant_id: tenantId,
          name: group.name,
          kind: group.kind,
          parent_id: group === committee ? (boards.get(trustees.name) ?? null) : null,
          description: group.description,
          quorum: group.quorum,
          created_at: founded,
          updated_at: founded,
          ...by,
        });
        boards.set(group.name, boardId);

        for (const [name, role, started] of group.members) {
          await insert('governance.board_member', {
            tenant_id: tenantId,
            board_id: boardId,
            person_id: person(name),
            role,
            started_on: dateFromNow(started),
            created_at: daysFromNow(started),
            updated_at: daysFromNow(started),
            ...by,
          });
        }

        for (const meeting of group.meetings) {
          const called = daysFromNow(meeting.on - 14);
          const held = meeting.on < 0;
          const meetingId = await insert('governance.meeting', {
            tenant_id: tenantId,
            board_id: boardId,
            title: meeting.title,
            held_on: dateFromNow(meeting.on),
            location: meeting.location,
            status: held ? 'held' : 'planned',
            minutes: meeting.minutes ?? '',
            created_at: called,
            updated_at: held ? daysFromNow(meeting.on + 2) : called,
            ...by,
          });
          for (const [index, [title, notes]] of meeting.agenda.entries()) {
            await insert('governance.agenda_item', {
              tenant_id: tenantId,
              meeting_id: meetingId,
              position: index,
              title,
              notes: notes ?? '',
              created_at: called,
            });
          }
          for (const decision of meeting.decisions ?? []) {
            const cast = (choice: string) =>
              (decision.votes ?? []).filter(([, made]) => made === choice).length;
            const count =
              decision.votes === undefined
                ? decision.count
                : ([cast('for'), cast('against'), cast('abstained')] as const);
            const decisionId = await insert('governance.decision_record', {
              tenant_id: tenantId,
              board_id: boardId,
              meeting_id: meetingId,
              title: decision.title,
              body: decision.body,
              outcome: decision.outcome,
              decided_on: dateFromNow(meeting.on),
              votes_for: count?.[0] ?? null,
              votes_against: count?.[1] ?? null,
              votes_abstained: count?.[2] ?? null,
              created_at: daysFromNow(meeting.on + 1),
              updated_at: daysFromNow(meeting.on + 1),
              ...by,
            });
            for (const [name, choice] of decision.votes ?? []) {
              await insert('governance.vote', {
                tenant_id: tenantId,
                decision_id: decisionId,
                person_id: person(name),
                choice,
                created_at: daysFromNow(meeting.on + 1),
              });
            }
          }
          // Approved last: approved minutes freeze the meeting and all it holds.
          if (meeting.approved !== undefined) {
            await client.query(
              `UPDATE governance.meeting
                  SET minutes_approved_at = $2, minutes_approved_by = $3, updated_at = $2
                WHERE id = $1`,
              [meetingId, daysFromNow(meeting.approved), admin],
            );
          }
        }
      }

      for (const [name, nature, summary, on, ended] of interests) {
        await insert('governance.declared_interest', {
          tenant_id: tenantId,
          person_id: person(name),
          nature,
          summary,
          declared_on: dateFromNow(on),
          ended_on: ended === undefined ? null : dateFromNow(ended),
          created_at: daysFromNow(on),
          updated_at: daysFromNow(ended ?? on),
          ...by,
        });
      }

      const committeeId = boards.get(committee.name) ?? null;
      const boardId = boards.get(trustees.name) ?? null;
      const rules: readonly Readonly<Record<string, unknown>>[] = [
        {
          duty: 'Approve an award of up to £5,000',
          action: 'award',
          ceiling_minor: 5_000_00,
          approvers: 1,
          holder_kind: 'role',
          holder_role: 'programme_manager',
        },
        {
          duty: 'Approve an award of up to £15,000',
          action: 'award',
          ceiling_minor: 15_000_00,
          approvers: 2,
          holder_kind: 'board',
          holder_board_id: committeeId,
          note: 'Two members of the committee, neither with an interest in the application. Given until the trustees review the scheme at their annual meeting.',
          // Ends soon, so Governance's overview asks someone to renew it.
          ends_on: dateFromNow(41),
        },
        {
          duty: 'Approve an award of any size',
          action: 'award',
          ceiling_minor: null,
          approvers: 3,
          holder_kind: 'board',
          holder_board_id: boardId,
        },
        {
          duty: 'Approve a payment run',
          action: 'payment',
          ceiling_minor: 50_000_00,
          approvers: 2,
          holder_kind: 'role',
          holder_role: 'payments_approver',
          note: 'A run above £50,000 goes to the trustees.',
          ends_on: dateFromNow(285),
        },
        {
          duty: 'Approve a payment run over £50,000',
          action: 'payment',
          ceiling_minor: null,
          approvers: 2,
          holder_kind: 'board',
          holder_board_id: boardId,
          note: 'The trustees decide at a meeting or by written resolution, and the payments approvers record it.',
        },
        {
          duty: 'Sign the annual report and accounts',
          action: null,
          ceiling_minor: null,
          approvers: 2,
          holder_kind: 'board',
          holder_board_id: boardId,
        },
      ];
      for (const rule of rules) {
        await insert('governance.delegation_rule', {
          tenant_id: tenantId,
          created_at: daysFromNow(-68),
          updated_at: daysFromNow(-68),
          ...by,
          ...rule,
        });
      }
    },
  );
}

const SENT_BODY = `Hello,

The Winter 2026 round of the Skills for Tomorrow Fund is open. We are offering grants of £1,000 to £10,000 for science, technology, maths and enterprise learning that opens doors to good local jobs.

If you have an idea and are not sure it fits, come to one of our drop-ins at the foundation office on Thursday afternoons, or reply to this message and one of the team will ring you.

You can read the guidance and start an application on our website.

Hollinsea Community Foundation`;

const DRAFT_BODY = `Hello,

Every summer we bring together the groups we have funded to share what they have learned. This year's evening will be at Hollinsea Town Hall.

We will write again with the date and how to book.

Hollinsea Community Foundation`;

/** The demo funder's consent purposes: the default, and its events. */
const DEMO_PURPOSES = [
  {
    key: 'future_funding',
    label: 'Future funding opportunities',
    description: 'News about future funding rounds',
    archived: false,
  },
  {
    key: 'events',
    label: 'Events and workshops',
    description: 'Invitations to our events and workshops',
    archived: false,
  },
];

async function writeCommunications(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const officerIndex = tenant.staff.findIndex(([g, f]) => g === OFFICER[0] && f === OFFICER[1]);
  const officer = writer.written['app.membership']?.[officerIndex] ?? manager;

  // Everyone who has sent an application, oldest account first.
  const { rows: applicants } = await client.query<{ id: string }>(
    `SELECT p.id
       FROM party.person p
      WHERE p.tenant_id = $1
        AND EXISTS (SELECT 1 FROM grants.application a
                     WHERE a.applicant_person_id = p.id AND a.status <> 'draft')
      ORDER BY p.created_at, p.id`,
    [tenantId],
  );
  if (applicants.length < 4) throw new Error('The demo funder has too few applicants to mail.');

  // The funder asks about events too (migration 0362), so the settings page and the mailing form show two purposes.
  await client.query('UPDATE app.tenant SET consent_purposes = $2 WHERE id = $1', [
    tenantId,
    JSON.stringify({ purposes: DEMO_PURPOSES }),
  ]);

  // Most agreed when they applied. The last two never did, and one who agreed has since said no.
  // Every other one who agreed also wants to hear about events.
  const agreed = applicants.slice(0, -2);
  const withdrew = agreed.at(-1);
  await backdated(client, [], async () => {
    for (const [index, { id }] of agreed.entries()) {
      if (index % 2 === 1 || id === withdrew?.id) continue;
      await insert('party.consent', {
        tenant_id: tenantId,
        person_id: id,
        purpose: 'events',
        channel: 'email',
        state: 'given',
        privacy_notice_version: PRIVACY_NOTICE_VERSION,
        source: 'staff',
        recorded_at: daysFromNow(-60 + index),
        recorded_by: officer,
      });
    }
    for (const [index, { id }] of agreed.entries()) {
      await insert('party.consent', {
        tenant_id: tenantId,
        person_id: id,
        purpose: 'future_funding',
        channel: 'email',
        state: 'given',
        privacy_notice_version: PRIVACY_NOTICE_VERSION,
        source: 'staff',
        recorded_at: daysFromNow(-120 + index),
        recorded_by: officer,
      });
    }
    if (withdrew !== undefined) {
      await insert('party.consent', {
        tenant_id: tenantId,
        person_id: withdrew.id,
        purpose: 'future_funding',
        channel: 'email',
        state: 'withdrawn',
        privacy_notice_version: PRIVACY_NOTICE_VERSION,
        source: 'staff',
        recorded_at: daysFromNow(-9),
        recorded_by: officer,
      });
    }
  });

  const queued = daysFromNow(-16);
  const completed = new Date(queued.getTime() + 4 * MINUTE);
  await backdated(
    client,
    [
      ['engage.mailing', 'set_created_at'],
      ['engage.delivery', 'set_created_at'],
      // A seeded mailing was sent in the past, with its outcomes as they fell.
      ['engage.delivery', 'check_delivery_mailing'],
    ],
    async () => {
      const sentId = await insert('engage.mailing', {
        tenant_id: tenantId,
        name: 'Winter 2026 round open',
        subject: 'The Skills for Tomorrow Fund is open for applications',
        body: SENT_BODY,
        audience_kind: 'everyone',
        purpose: 'future_funding',
        state: 'sent',
        queued_at: queued,
        queued_by: manager,
        completed_at: completed,
        created_at: daysFromNow(-18),
        created_by: manager,
        updated_at: completed,
        updated_by: manager,
      });
      for (const [index, { id }] of agreed.entries()) {
        // One address bounced; everyone else got it.
        const failed = index === 2;
        await insert('engage.delivery', {
          tenant_id: tenantId,
          mailing_id: sentId,
          person_id: id,
          state: failed ? 'failed' : 'sent',
          code: failed ? 'rejected' : null,
          attempted_at: new Date(queued.getTime() + (1 + (index % 3)) * MINUTE),
          created_at: queued,
          updated_at: completed,
        });
      }
      await insert('engage.mailing', {
        tenant_id: tenantId,
        name: 'Summer celebration: save the date',
        subject: 'Save the date: our summer celebration evening',
        body: DRAFT_BODY,
        audience_kind: 'everyone',
        purpose: 'future_funding',
        state: 'draft',
        created_at: daysFromNow(-2),
        created_by: manager,
        updated_at: daysFromNow(-1),
        updated_by: manager,
      });
    },
  );
}

async function writeIntegrations(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  await backdated(
    client,
    [
      ['connect.api_client', 'set_created_at'],
      ['connect.api_client', 'set_changes_approved_at'],
      ['connect.api_client_secret', 'set_secret_times'],
      ['connect.webhook', 'set_created_at'],
      ['connect.webhook', 'set_updated_at'],
      ['connect.webhook_delivery', 'set_created_at'],
      ['connect.webhook_delivery', 'set_updated_at'],
      ['connect.webhook_attempt', 'set_created_at'],
    ],
    async () => {
      const created = daysFromNow(-40);
      const clientId = await insert('connect.api_client', {
        tenant_id: tenantId,
        name: 'Finance dashboard',
        permissions: ['grants.applications.read', 'grants.data.export'],
        ceiling: 'internal',
        last_used_at: daysFromNow(-1),
        created_at: created,
        created_by: admin,
        updated_at: created,
        updated_by: admin,
      });
      // The hash of a secret nobody was shown, so no one can use this client.
      await insert('connect.api_client_secret', {
        tenant_id: tenantId,
        client_id: clientId,
        secret_hash: randomBytes(32),
        expires_at: daysFromNow(325),
        created_at: created,
        created_by: admin,
      });
      await writeWebhook(writer, clientId, admin);
      // One that may change something: its events, and who came to them.
      const chosen = daysFromNow(-22);
      const events = await insert('connect.api_client', {
        tenant_id: tenantId,
        name: 'Event bookings',
        permissions: ['engage.mailings.read', 'engage.events.manage'],
        ceiling: 'personal',
        changes_approved_by: admin,
        changes_approved_at: chosen,
        last_used_at: daysFromNow(-3),
        created_at: chosen,
        created_by: admin,
        updated_at: chosen,
        updated_by: admin,
      });
      await insert('connect.api_client_secret', {
        tenant_id: tenantId,
        client_id: events,
        secret_hash: randomBytes(32),
        expires_at: daysFromNow(343),
        created_at: chosen,
        created_by: admin,
      });

      const retired = daysFromNow(-200);
      await insert('connect.api_client', {
        tenant_id: tenantId,
        name: 'Website grants map',
        permissions: ['grants.data.export'],
        ceiling: 'internal',
        last_used_at: daysFromNow(-31),
        revoked_at: daysFromNow(-30),
        created_at: retired,
        created_by: admin,
        updated_at: daysFromNow(-30),
        updated_by: admin,
      });
    },
  );
}

/** The tools the administrator switched on, by their catalogue names: none carries personal data, and one only drafts. proposals.ts adds the ones that ask for a change. */
const AGENT_TOOLS = [
  'impact_list_frameworks',
  'impact_read_framework_summary',
  'grants_list_submissions',
  'grants_list_commitments',
  'insight_list_reports',
  'engage_list_mailings',
  'engage_list_events',
  'governance_list_boards',
  'connect_save_draft',
] as const;

/** What the programme manager let the office assistant use. */
const CONNECTED_TOOLS = [
  'impact_list_frameworks',
  'impact_read_framework_summary',
  'grants_list_submissions',
  'grants_list_commitments',
  'connect_save_draft',
];

const BOARD_SUMMARY = `Connected communities: where we are

People supported to get online is ahead of the year's target, helped by the device lending scheme. Learners who finish a course is behind: two of the five projects started late, and their first figures arrive with the spring reports.

Suggested for the board: note the progress, and ask the grants committee to look at the course projects again in March.`;

const LATE_EMAIL = `Hello,

Your first progress report was due last week and we have not had it yet. If something has got in the way, reply to this email and we can agree a new date.

You can send the report from your grant page in the applicant portal.

Best wishes,
The grants team`;

/**
 * AI agent access as a funder uses it (#304): switched on with tools that
 * carry no personal data, one registered agent, the programme manager's
 * connection to it with a short call log, and drafts it left for them. An
 * older connection the member ended shows the other state. The agent's
 * return address is under example.org and no code or token is issued, so
 * nothing here can sign in as anyone.
 */
async function writeAgents(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  const manager = writer.member('programme_manager');
  await backdated(
    client,
    [
      ['connect.agent_settings', 'set_created_at'],
      ['connect.agent_settings', 'set_updated_at'],
      ['connect.agent_tool', 'set_created_at'],
      ['connect.agent_tool', 'set_updated_at'],
      ['connect.agent_client', 'set_created_at'],
      ['connect.agent_client', 'set_updated_at'],
      ['connect.agent_connection', 'set_connection_times'],
      ['connect.agent_call', 'set_created_at'],
      ['connect.agent_draft', 'set_created_at'],
      ['connect.agent_draft', 'check_agent_draft'],
    ],
    async () => {
      const switchedOn = daysFromNow(-130);
      await insert('connect.agent_settings', {
        tenant_id: tenantId,
        enabled: true,
        created_at: switchedOn,
        updated_at: switchedOn,
        updated_by: admin,
      });
      for (const tool of AGENT_TOOLS) {
        await insert('connect.agent_tool', {
          tenant_id: tenantId,
          tool,
          personal: false,
          created_at: switchedOn,
          updated_at: switchedOn,
          updated_by: admin,
        });
      }
      const registered = daysFromNow(-129);
      const agentId = await insert('connect.agent_client', {
        tenant_id: tenantId,
        name: 'Office assistant',
        redirect_uris: ['https://assistant.example.org/oauth/callback'],
        created_at: registered,
        created_by: admin,
        updated_at: registered,
        updated_by: admin,
      });

      // A first try with every tool the manager could pick, ended after a week.
      const tried = daysFromNow(-18);
      await insert('connect.agent_connection', {
        tenant_id: tenantId,
        agent_client_id: agentId,
        membership_id: manager,
        tools: [...AGENT_TOOLS],
        ceiling: 'internal',
        last_used_at: daysFromNow(-13),
        expires_at: new Date(tried.getTime() + 90 * DAY),
        created_at: tried,
        revoked_at: daysFromNow(-12),
        revoke_reason: 'by_member',
      });

      const connected = daysFromNow(-12);
      const connectionId = await insert('connect.agent_connection', {
        tenant_id: tenantId,
        agent_client_id: agentId,
        membership_id: manager,
        tools: CONNECTED_TOOLS,
        ceiling: 'internal',
        last_used_at: daysFromNow(-1),
        expires_at: new Date(connected.getTime() + 90 * DAY),
        created_at: connected,
      });
      const calls: readonly (readonly [daysAgo: number, tool: string])[] = [
        [11, 'impact_list_frameworks'],
        [11, 'impact_read_framework_summary'],
        [8, 'grants_list_submissions'],
        [8, 'grants_list_commitments'],
        [4, 'impact_read_framework_summary'],
        [4, 'connect_save_draft'],
        [1, 'grants_list_submissions'],
        [1, 'connect_save_draft'],
      ];
      for (const [index, [daysAgo, tool]] of calls.entries()) {
        await insert('connect.agent_call', {
          tenant_id: tenantId,
          connection_id: connectionId,
          tool,
          status: 200,
          created_at: new Date(daysFromNow(-daysAgo).getTime() + index * MINUTE),
        });
      }

      const drafts = [
        ['summary', 'Connected communities: progress for the winter board', BOARD_SUMMARY, 4, null],
        ['email', 'Reminder: your first progress report', LATE_EMAIL, 1, null],
        [
          'note',
          'Questions for the Skills for Tomorrow panel',
          'Ask each shortlisted project how learners will reach the course without a car, and who runs it if the lead tutor leaves.',
          8,
          daysFromNow(-7),
        ],
      ] as const;
      for (const [kind, title, body, daysAgo, used] of drafts) {
        await insert('connect.agent_draft', {
          tenant_id: tenantId,
          connection_id: connectionId,
          membership_id: manager,
          kind,
          title,
          body,
          state: used === null ? 'waiting' : 'used',
          settled_at: used,
          created_at: daysFromNow(-daysAgo),
        });
      }
    },
  );
}

/** The events the demo webhook listens for, as the grants contracts name them. */
const WEBHOOK_EVENTS = ['grants.application_submitted.v1', 'grants.decision_released.v1'];

/**
 * A webhook on the finance dashboard's client, paused by its administrator,
 * and what it delivered before that: mostly delivered, one that failed twice
 * and then went through, and one the receiver refused. Its address is under
 * example.org, which never answers, and it has no signing secret, so nothing
 * here can reach anyone even if someone switches it back on.
 */
async function writeWebhook(writer: PartWriter, clientId: string, admin: string): Promise<void> {
  const { insert, tenantId } = writer;
  const created = daysFromNow(-35);
  const webhookId = await insert('connect.webhook', {
    tenant_id: tenantId,
    client_id: clientId,
    url: 'https://finance.example.org/fairfold/events',
    event_types: WEBHOOK_EVENTS,
    paused: true,
    created_at: created,
    created_by: admin,
    updated_at: daysFromNow(-2),
    updated_by: admin,
  });
  type Try = readonly [status: number | null, code: string | null];
  const log: readonly (readonly [daysAgo: number, event: number, tries: readonly Try[]])[] = [
    [14, 0, [[204, null]]],
    [12, 0, [[204, null]]],
    [10, 1, [[204, null]]],
    [
      9,
      0,
      [
        [null, 'timeout'],
        [503, 'http_error'],
        [204, null],
      ],
    ],
    [7, 1, [[204, null]]],
    [5, 0, [[410, 'http_error']]],
    [3, 0, [[204, null]]],
  ];
  let sequence = 0;
  for (const [daysAgo, event, tries] of log) {
    sequence += 1;
    const at = daysFromNow(-daysAgo);
    const delivered = tries.at(-1)?.[1] === null;
    const deliveryId = await insert('connect.webhook_delivery', {
      tenant_id: tenantId,
      webhook_id: webhookId,
      event_id: randomUUID(),
      event_type: WEBHOOK_EVENTS[event],
      sequence,
      state: delivered ? 'delivered' : 'failed',
      code: delivered ? null : (tries.at(-1)?.[1] ?? null),
      created_at: at,
      updated_at: new Date(at.getTime() + tries.length * 5 * MINUTE),
    });
    for (const [index, [status, code]] of tries.entries()) {
      await insert('connect.webhook_attempt', {
        tenant_id: tenantId,
        delivery_id: deliveryId,
        number: index + 1,
        http_status: status,
        duration_ms: code === 'timeout' ? 10_000 : 180 + index * 40,
        code,
        created_at: new Date(at.getTime() + index * 5 * MINUTE),
      });
    }
  }
}

/** How far ahead an instalment is sent to Payments. */
const SEND_AHEAD_DAYS = 45;

async function writePayments(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  // What Payments will pay without waiting on a report: unpaid instalments
  // the funder is bound to make, on awards the applicant has been told of.
  const { rows: due } = await client.query<{
    id: string;
    organisation_id: string;
    amount_minor: string;
    due_on: string;
  }>(
    `SELECT p.id, a.organisation_id, p.amount_minor, p.due_on::text AS due_on
       FROM grants.payment p
       JOIN grants.application a ON a.id = p.application_id
       JOIN grants.decision d ON d.application_id = a.id
      WHERE p.tenant_id = $1
        AND p.basis = 'liability'
        AND p.paid_on IS NULL
        AND p.due_on BETWEEN current_date AND $2
        AND d.outcome = 'accepted'
        AND d.released_at IS NOT NULL
      ORDER BY p.due_on, p.id`,
    [tenantId, dateFromNow(SEND_AHEAD_DAYS)],
  );
  if (due.length === 0) throw new Error('The demo funder has no instalment to send to Payments.');

  const sent = daysFromNow(-2);
  await backdated(
    client,
    // The request names the member who sent it, though no session of theirs is open here.
    [['finance.payment_request', 'check_payment_request_insert']],
    async () => {
      for (const row of due) {
        await insert('finance.payment_request', {
          tenant_id: tenantId,
          payee_party_id: row.organisation_id,
          amount_minor: row.amount_minor,
          currency: 'GBP',
          due_on: row.due_on,
          source_module: 'grants',
          source_kind: 'award_payment',
          source_id: row.id,
          status: 'requested',
          requested_by: manager,
          requested_at: sent,
        });
        await client.query(
          'UPDATE grants.payment SET requested_at = $2, requested_by = $3 WHERE id = $1',
          [row.id, sent, manager],
        );
      }
    },
  );
}

/** Run after the awards are written: Payments takes its instalments from them. */
export async function writeTools(writer: PartWriter): Promise<void> {
  await writeGovernance(writer);
  await writeCommunications(writer);
  await writeIntegrations(writer);
  await writeAgents(writer);
  await writePayments(writer);
}
