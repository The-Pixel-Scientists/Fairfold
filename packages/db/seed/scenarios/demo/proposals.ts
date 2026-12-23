// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changes agents proposed to the demo funder's records (ADR 0082): six that
// wait for someone to decide, one of them overtaken by a colleague, and five
// months of what was made, declined, withdrawn or left too long. Each one
// that waits says what the record really holds, so it can be made. Run it
// last of all, since it reads what the other parts wrote.

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);

/** How long a change waits, unless the funder says otherwise. */
const WAIT_DAYS = 14;

export const PROPOSING_TOOLS = [
  'party_propose_organisation_details',
  'party_propose_person_details',
  'crm_propose_interaction',
  'grants_propose_submission_owner',
  'grants_propose_submission_labels',
  'assure_propose_visit',
] as const;

type Tool = (typeof PROPOSING_TOOLS)[number];
type Values = Readonly<Record<string, unknown>>;

interface About {
  readonly recordId: string;
  readonly partyId: string;
  readonly label: string;
  readonly path: string;
  readonly params: Values;
}

interface Proposal {
  readonly tool: Tool;
  readonly about: About;
  readonly change: Values;
  readonly was: Values;
  readonly becomes: Values;
  readonly reason: string;
  /** How many days ago it was proposed. */
  readonly ago: number;
  readonly outcome?: {
    readonly state: 'made' | 'declined' | 'withdrawn' | 'expired';
    readonly by: 'officer' | 'manager' | null;
    /** Hours from proposal to decision. */
    readonly after: number;
    readonly note?: string;
  };
}

interface Organisation {
  readonly id: string;
  readonly name: string;
  readonly website: string | null;
}

export async function writeProposals(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  const people = {
    manager: writer.member('programme_manager'),
    officer: writer.member('due_diligence_officer'),
  };

  const {
    rows: [agent],
  } = await client.query<{ id: string }>(
    "SELECT id FROM connect.agent_client WHERE name = 'Office assistant'",
  );
  const { rows: organisations } = await client.query<Organisation>(
    `SELECT o.id, o.name, o.website
       FROM party.organisation o
      WHERE EXISTS (SELECT 1 FROM grants.application a WHERE a.organisation_id = o.id)
      ORDER BY o.name LIMIT 24`,
  );
  const { rows: applications } = await client.query<{
    id: string;
    organisation_id: string;
    label: string;
  }>(
    `SELECT a.id, a.organisation_id, o.name || ', ' || r.title AS label
       FROM grants.application a
       JOIN grants.round r ON r.id = a.round_id
       JOIN party.organisation o ON o.id = a.organisation_id
      WHERE a.status <> 'draft'
        AND NOT EXISTS (SELECT 1 FROM grants.application_owner w WHERE w.application_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM grants.application_label l WHERE l.application_id = a.id)
      ORDER BY a.submitted_at DESC NULLS LAST, a.id LIMIT 4`,
  );
  const {
    rows: [label],
  } = await client.query<{ id: string }>("SELECT id FROM grants.label WHERE name = 'Budget query'");
  const {
    rows: [visit],
  } = await client.query<{
    id: string;
    organisation_id: string;
    name: string;
    findings: string;
  }>(
    `SELECT v.id, v.organisation_id, o.name, v.findings
       FROM assure.monitoring_visit v
       JOIN party.organisation o ON o.id = v.organisation_id
      WHERE NOT v.planned
      ORDER BY v.visited_on DESC, v.id LIMIT 1`,
  );
  if (
    agent === undefined ||
    label === undefined ||
    visit === undefined ||
    organisations.length < 12 ||
    applications.length < 4
  ) {
    throw new Error('The demo funder has too little for an agent to propose changes to.');
  }

  const organisation = (index: number) => {
    const found = organisations[index % organisations.length] as Organisation;
    const about: About = {
      recordId: found.id,
      partyId: found.id,
      label: found.name,
      path: `/crm/organisations/${found.id}`,
      params: { organisationId: found.id },
    };
    return { found, about, timeline: { ...about, params: { partyId: found.id } } };
  };
  const application = (index: number): About => {
    const found = applications[index] as (typeof applications)[number];
    return {
      recordId: found.id,
      partyId: found.organisation_id,
      label: found.label,
      path: `/submissions/${found.id}`,
      params: { submissionId: found.id },
    };
  };

  const website = (index: number, ago: number, reason: string): Proposal => {
    const { found, about } = organisation(index);
    const next = `https://www.${found.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')}.example/`;
    return {
      tool: 'party_propose_organisation_details',
      about,
      change: { website: next },
      was: { website: found.website ?? '' },
      becomes: { website: next },
      reason,
      ago,
    };
  };
  const note = (
    index: number,
    ago: number,
    kind: 'note' | 'call' | 'email',
    summary: string,
    reason: string,
  ): Proposal => {
    const occurredAt = daysFromNow(-ago - 1).toISOString();
    return {
      tool: 'crm_propose_interaction',
      about: organisation(index).timeline,
      change: { kind, occurredAt, summary },
      was: { kind: null, occurredAt: null, summary: null },
      becomes: { kind, occurredAt, summary },
      reason,
      ago,
    };
  };
  const findings = `${visit.findings}\n\nThey have asked for a second visit in the spring, to see the garden once it is planted.`;
  const renamed = organisation(3);
  const oldName = `${renamed.found.name} Group`;

  const waiting: readonly Proposal[] = [
    {
      tool: 'grants_propose_submission_owner',
      about: application(0),
      change: { ownerId: people.manager },
      was: { ownerId: null },
      becomes: { ownerId: people.manager },
      reason:
        'Nobody owns this application yet, and you looked after the last two from the same group.',
      ago: 1,
    },
    website(
      0,
      2,
      'Their last progress report gives a new web address, and the one on the record no longer opens.',
    ),
    {
      tool: 'grants_propose_submission_labels',
      about: application(1),
      change: { add: [label.id] },
      was: { labels: [] },
      becomes: { labels: [label.id] },
      reason: 'The staff costs in the budget come to more than the total they asked for.',
      ago: 3,
    },
    note(
      1,
      5,
      'call',
      'They rang to say their opening hours change in the new year, and that the hall is closed for the first week of January.',
      'You asked me to keep the timeline up to date from the call notes.',
    ),
    {
      tool: 'assure_propose_visit',
      about: {
        recordId: visit.id,
        partyId: visit.organisation_id,
        label: `Visit to ${visit.name}`,
        path: `/assure/visits/${visit.id}`,
        params: { visitId: visit.id },
      },
      change: { findings },
      was: { findings: visit.findings },
      becomes: { findings },
      reason: 'The follow-up email asks for a second visit, and the findings do not mention it.',
      ago: 6,
    },
    // Overtaken: a colleague changed the name after the agent read it, so it cannot be made.
    {
      tool: 'party_propose_organisation_details',
      about: { ...renamed.about, label: oldName },
      change: { name: `${renamed.found.name} CIO` },
      was: { name: oldName },
      becomes: { name: `${renamed.found.name} CIO` },
      reason: 'Their letterhead now says they are a charitable incorporated organisation.',
      ago: 12,
    },
  ];

  const REASONS = [
    'The signature on their last email gives this address.',
    'Their annual report has a different address from the record.',
    'The one on the record goes to a page that is for sale.',
  ] as const;
  const history: readonly Proposal[] = (
    [
      [125, 'made', 'officer', 5],
      [121, 'declined', 'manager', 26, 'The letter is from another group with a similar name.'],
      [112, 'made', 'manager', 3],
      [104, 'expired', null, WAIT_DAYS * 24],
      [96, 'made', 'officer', 20],
      [90, 'made', 'manager', 8],
      [83, 'declined', 'manager', 44, 'They use this address for one event only.'],
      [71, 'made', 'officer', 2],
      [66, 'withdrawn', 'manager', 1],
      [60, 'made', 'manager', 30],
      [52, 'made', 'officer', 16],
      [47, 'declined', 'officer', 9],
      [39, 'made', 'manager', 4],
      [30, 'made', 'officer', 27],
      [24, 'made', 'manager', 6],
      [18, 'declined', 'manager', 12, 'Already on the timeline.'],
      [10, 'made', 'officer', 3],
      [7, 'made', 'manager', 21],
    ] as const
  ).map(([ago, state, by, after, why], index) => ({
    ...(index % 3 === 2
      ? note(
          index + 4,
          ago,
          'email',
          'They wrote to thank us and to say the first session was full.',
          'The email is in the shared inbox and not on the timeline.',
        )
      : website(index + 4, ago, REASONS[index % REASONS.length] as string)),
    outcome: { state, by, after, ...(why === undefined ? {} : { note: why }) },
  }));

  await backdated(
    client,
    [
      ['connect.agent_tool', 'set_created_at'],
      ['connect.agent_tool', 'set_updated_at'],
      ['connect.agent_connection', 'set_connection_times'],
      ['connect.agent_proposal', 'check_agent_proposal'],
    ],
    async () => {
      const switchedOn = daysFromNow(-130);
      for (const tool of PROPOSING_TOOLS) {
        await insert('connect.agent_tool', {
          tenant_id: tenantId,
          tool,
          personal: true,
          created_at: switchedOn,
          updated_at: switchedOn,
          updated_by: admin,
        });
      }
      // One connection for the past five months' changes, lapsed since, and one in use.
      const connect = (from: number, used: number) =>
        insert('connect.agent_connection', {
          tenant_id: tenantId,
          agent_client_id: agent.id,
          membership_id: people.manager,
          tools: [...PROPOSING_TOOLS],
          ceiling: 'personal',
          last_used_at: daysFromNow(-used),
          expires_at: daysFromNow(90 - from),
          created_at: daysFromNow(-from),
        });
      const [earlier, current] = [await connect(128, 39), await connect(38, 1)];
      for (const proposal of [...history, ...waiting]) {
        const { about, outcome, ago } = proposal;
        const created = daysFromNow(-ago);
        await insert('connect.agent_proposal', {
          tenant_id: tenantId,
          connection_id: ago > 38 ? earlier : current,
          membership_id: people.manager,
          tool: proposal.tool,
          record_id: about.recordId,
          subject_party_id: about.partyId,
          label: about.label,
          path: about.path,
          params: JSON.stringify(about.params),
          change: JSON.stringify(proposal.change),
          was: JSON.stringify(proposal.was),
          becomes: JSON.stringify(proposal.becomes),
          agent_reason: proposal.reason,
          state: outcome?.state ?? 'waiting',
          note: outcome?.note ?? null,
          settled_by: outcome?.by ? people[outcome.by] : null,
          settled_at:
            outcome === undefined ? null : new Date(created.getTime() + outcome.after * HOUR),
          expires_at: new Date(created.getTime() + WAIT_DAYS * DAY),
          created_at: created,
        });
      }
    },
  );
}
