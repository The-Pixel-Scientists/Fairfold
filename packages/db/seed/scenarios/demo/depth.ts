// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's records for the tools v0.8 and v0.9 added, so a persona
// opening Risks, My tasks, Events, Mailing templates, the question bank, an
// organisation's relationships or an application's partners finds the
// funder's real working life there rather than an empty page:
//
// - risks on the live grants, each with its latest review (migration 0280);
// - partners on three applications (0283);
// - a past grantee convening with who came, an upcoming workshop and a
//   site visit (0285);
// - mailing templates the team reuses (0309);
// - the grant manager's and due diligence officer's tasks, on grants and
//   organisations, some overdue and one done (0305);
// - links between people and organisations: trustees, staff, partners and a
//   parent body (0301);
// - the questions the funder asks in every form, in its question bank (0288).
//
// Everything hangs off records the rest of the demo seed made, found by
// name; a record that is missing is skipped rather than failing the seed.

import { fieldSchema } from '@pixel-scientists/domain/forms';

import type { PartWriter } from '../wave1/write.ts';

/** `days` from today as an ISO date: negative is in the past. */
function day(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

interface Ids {
  readonly organisation: ReadonlyMap<string, string>;
  readonly person: ReadonlyMap<string, string>;
  /** The live grant's application, by its organisation's name. */
  readonly grant: ReadonlyMap<string, string>;
  readonly programme: ReadonlyMap<string, string>;
}

async function lookUp(writer: PartWriter): Promise<Ids> {
  const { client, tenantId } = writer;
  const organisations = await client.query<{ id: string; name: string }>(
    'SELECT id, name FROM party.organisation WHERE tenant_id = $1 ORDER BY created_at, id',
    [tenantId],
  );
  const people = await client.query<{ id: string; name: string }>(
    `SELECT id, given_name || ' ' || family_name AS name
       FROM party.person WHERE tenant_id = $1 AND given_name IS NOT NULL
      ORDER BY created_at, id`,
    [tenantId],
  );
  // The live grants outside the five-year archive, by the grantee's name.
  const grants = await client.query<{ id: string; name: string }>(
    `SELECT a.id, o.name
       FROM grants.application a
       JOIN grants.decision d ON d.application_id = a.id
       JOIN grants.round r ON r.id = a.round_id
       JOIN grants.programme p ON p.id = r.programme_id
       JOIN party.organisation o ON o.id = a.organisation_id
      WHERE a.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
        AND p.title <> 'Neighbourhood Fund'
      ORDER BY a.submitted_at, a.id`,
    [tenantId],
  );
  const programmes = await client.query<{ id: string; title: string }>(
    'SELECT id, title FROM grants.programme WHERE tenant_id = $1',
    [tenantId],
  );
  // The first of a name wins: the demo has a few organisations with near twins.
  const first = (rows: readonly { id: string; name: string }[]) => {
    const map = new Map<string, string>();
    for (const row of rows) if (!map.has(row.name)) map.set(row.name, row.id);
    return map;
  };
  return {
    organisation: first(organisations.rows),
    person: first(people.rows),
    grant: first(grants.rows),
    programme: new Map(programmes.rows.map((row) => [row.title, row.id])),
  };
}

const RISKS = [
  {
    grantee: 'Coldwell Staithes Mission Hall Trust',
    category: 'delivery',
    title: 'Roof repairs may delay the move into the hall',
    description:
      'The building survey found slipped slates over the room the digital café will use. The trust is waiting on a second quote.',
    likelihood: 3,
    impact: 4,
    status: 'open',
    mitigation:
      'The café can start in the vestry for the first term. Callum to check progress at the January call.',
    reviewIn: 21,
  },
  {
    grantee: 'Low Fellgate Young Carers',
    category: 'safeguarding',
    title: 'Young carers meeting volunteers online',
    description:
      'Sessions move to video calls in the school holidays, so volunteers will be in touch with under-18s outside the group’s premises.',
    likelihood: 2,
    impact: 5,
    status: 'managed',
    mitigation:
      'Policy updated to cover online sessions; two adults on every call, recorded on the group’s own account. Seen and accepted on the visit in November.',
    reviewIn: 90,
  },
  {
    grantee: 'Staithes Tidal Energy Club',
    category: 'financial',
    title: 'Match funding from the district council not yet confirmed',
    description:
      'A third of the turbine’s cost depends on the council’s community energy fund, which decides in February.',
    likelihood: 3,
    impact: 5,
    status: 'open',
    mitigation:
      'Second instalment held until the council’s letter arrives. If it falls through, the club will phase the build over two years.',
    reviewIn: 45,
  },
  {
    grantee: 'Hollinsea Men’s Shed',
    category: 'delivery',
    title: 'Only one volunteer can lead the repair sessions',
    description:
      'The laptop refurbishing sessions depend on one retired engineer. If he steps back, sessions stop.',
    likelihood: 3,
    impact: 3,
    status: 'managed',
    mitigation: 'Two members are shadowing him and will lead alone from March.',
    reviewIn: 60,
  },
  {
    grantee: 'Brantmoor Women’s Network',
    category: 'reputation',
    title: 'Local press interest in the women-only sessions',
    description:
      'A councillor has questioned the women-only format in the local paper. The network expects more coverage.',
    likelihood: 2,
    impact: 2,
    status: 'closed',
    mitigation:
      'The network explained why women-only sessions are lawful and needed. The paper printed their reply and the story has died down.',
    reviewIn: null,
  },
  {
    grantee: 'Brantmoor Digital Den',
    category: 'fraud',
    title: 'Devices given out could be resold',
    description:
      'The Den gives refurbished laptops to people referred by the job centre. Some could be sold on.',
    likelihood: 2,
    impact: 3,
    status: 'managed',
    mitigation:
      'Each laptop is marked and logged against the person who receives it, and the Den checks in after a month.',
    reviewIn: 120,
  },
  {
    grantee: 'Coldwell Coders',
    category: 'compliance',
    title: 'Prize money paid before the code of conduct is signed',
    description: 'The prize terms ask every team member to sign the code of conduct first.',
    likelihood: 1,
    impact: 3,
    status: 'open',
    mitigation: 'Two of the five team members still to sign. Payment held until they do.',
    reviewIn: 14,
  },
] as const;

async function writeRisks(writer: PartWriter, ids: Ids): Promise<void> {
  const { insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const officer = writer.member('due_diligence_officer');
  for (const [index, risk] of RISKS.entries()) {
    const applicationId = ids.grant.get(risk.grantee);
    if (applicationId === undefined) continue;
    const owner = index % 2 === 0 ? manager : officer;
    const riskId = await insert('grants.risk', {
      tenant_id: tenantId,
      application_id: applicationId,
      category: risk.category,
      title: risk.title,
      description: risk.description,
      owner_id: owner,
      created_by: owner,
      updated_by: owner,
    });
    await insert('grants.risk_review', {
      tenant_id: tenantId,
      risk_id: riskId,
      likelihood: risk.likelihood,
      impact: risk.impact,
      status: risk.status,
      mitigation: risk.mitigation,
      review_on: risk.reviewIn === null ? null : day(risk.reviewIn),
      reviewed_by: owner,
    });
  }
}

const PARTNERS = [
  {
    grantee: 'Brantmoor Digital Den',
    organisation: 'Brantmoor Women’s Network',
    role: 'delivery_partner',
    shareMinor: 1_500_00,
    note: 'Runs the women-only sessions at its Quay Street centre and refers members for laptops.',
  },
  {
    grantee: 'Staithes Tidal Energy Club',
    organisation: 'Ravensholt Trading Ltd',
    role: 'co_funder',
    shareMinor: 2_500_00,
    note: 'Gives the turbine’s cabling and fitting at cost, worth £2,500.',
  },
  {
    grantee: 'Low Fellgate Young Carers',
    organisation: 'Oakhanger Vale Young Carers',
    role: 'adviser',
    shareMinor: null,
    note: 'Shares its online safeguarding policy and trains the group’s volunteers.',
  },
] as const;

async function writePartners(writer: PartWriter, ids: Ids): Promise<void> {
  const { insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  for (const partner of PARTNERS) {
    const applicationId = ids.grant.get(partner.grantee);
    const organisationId = ids.organisation.get(partner.organisation);
    if (applicationId === undefined || organisationId === undefined) continue;
    await insert('grants.application_partner', {
      tenant_id: tenantId,
      application_id: applicationId,
      organisation_id: organisationId,
      role: partner.role,
      share_minor: partner.shareMinor,
      note: partner.note,
      created_by: manager,
      updated_by: manager,
    });
  }
}

/** Who came to what: a grantee's contact, their organisation, and their part. */
const CONVENING = [
  ['Jordan Heslop', 'Brantmoor Digital Den', 'spoke'],
  ['Claire Dobson', 'Brantmoor Women’s Network', 'attended'],
  ['Joe Tait', 'Coldwell Staithes Mission Hall Trust', 'attended'],
  ['Derek Pattinson', 'Hollinsea Men’s Shed', 'attended'],
  ['Aisha Rahman', 'Low Fellgate Young Carers', 'did_not_attend'],
] as const;

const WORKSHOP = [
  ['Nadia Pearson', 'Staithes Tidal Energy Club', 'registered'],
  ['Isla Ridley', 'Coldwell Coders', 'registered'],
  ['Joe Tait', 'Coldwell Staithes Mission Hall Trust', 'invited'],
] as const;

async function writeEvents(writer: PartWriter, ids: Ids): Promise<void> {
  const { insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const events = [
    {
      title: 'Digital Inclusion Fund grantee get-together',
      kind: 'convening',
      startsOn: day(-38),
      place: 'Hollinsea Library, Harbour Room',
      description:
        'A morning for this year’s Digital Inclusion grantees to share what is working, with lunch. Jordan from Brantmoor Digital Den talked about running laptop refurbishing with volunteers.',
      capacity: 30,
      programme: 'Digital Inclusion Fund',
      people: CONVENING,
    },
    {
      title: 'Community energy: planning your build',
      kind: 'workshop',
      startsOn: day(24),
      place: 'Staithes Sailing Club',
      description:
        'A hands-on afternoon on planning permission, grid connections and insurance for community energy projects, with the district council’s energy officer.',
      capacity: 20,
      programme: 'Net Zero Coast Challenge',
      people: WORKSHOP,
    },
    {
      title: 'Trustees’ visit to Hollinsea Men’s Shed',
      kind: 'visit',
      startsOn: day(9),
      place: 'Hollinsea Men’s Shed, Ropewalk Yard',
      description:
        'Two trustees see the laptop refurbishing sessions before the board reviews the Digital Inclusion Fund.',
      capacity: 6,
      programme: 'Digital Inclusion Fund',
      people: [['Derek Pattinson', 'Hollinsea Men’s Shed', 'registered']] as const,
    },
  ];
  for (const event of events) {
    const eventId = await insert('engage.event', {
      tenant_id: tenantId,
      title: event.title,
      kind: event.kind,
      starts_on: event.startsOn,
      place: event.place,
      description: event.description,
      capacity: event.capacity,
      programme_id: ids.programme.get(event.programme) ?? null,
      created_by: manager,
      updated_by: manager,
    });
    for (const [person, organisation, status] of event.people) {
      const personId = ids.person.get(person);
      if (personId === undefined) continue;
      await insert('engage.event_attendee', {
        tenant_id: tenantId,
        event_id: eventId,
        person_id: personId,
        organisation_id: ids.organisation.get(organisation) ?? null,
        status,
        created_by: manager,
        updated_by: manager,
      });
    }
  }
}

const TEMPLATES = [
  {
    name: 'Round opening',
    subject: 'Applications are open',
    body: 'Dear friends,\n\nApplications to the fund are now open. Read the guidance and apply online before the closing date.\n\nIf you are not sure your idea fits, call us and we will talk it through.\n\nWith best wishes,\nThe grants team',
  },
  {
    name: 'Grantee newsletter',
    subject: 'News from the Foundation',
    body: 'Dear friends,\n\nHere is what has happened across the projects we fund this season, and what is coming up.\n\nWith best wishes,\nThe grants team',
  },
  {
    name: 'Report reminder',
    subject: 'Your progress report is due soon',
    body: 'Dear friends,\n\nA reminder that your progress report is due at the end of the month. Sign in to see the questions. If anything has changed in your project, tell us in the report: we would rather know.\n\nWith best wishes,\nThe grants team',
  },
] as const;

async function writeTemplates(writer: PartWriter): Promise<void> {
  const { insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  for (const template of TEMPLATES) {
    await insert('engage.mailing_template', {
      tenant_id: tenantId,
      ...template,
      created_by: manager,
      updated_by: manager,
    });
  }
}

const TASKS = [
  {
    title: 'Chase the roof quote',
    detail: 'The trust expected the second quote by the end of last month.',
    grantee: 'Coldwell Staithes Mission Hall Trust',
    on: 'grant',
    due: -3,
    who: 'programme_manager',
    done: false,
  },
  {
    title: 'Check the council’s match funding letter',
    detail: 'Release the second instalment only once the letter is on file.',
    grantee: 'Staithes Tidal Energy Club',
    on: 'grant',
    due: 40,
    who: 'programme_manager',
    done: false,
  },
  {
    title: 'Book the January check-in call',
    detail: '',
    grantee: 'Hollinsea Men’s Shed',
    on: 'grant',
    due: 7,
    who: 'programme_manager',
    done: false,
  },
  {
    title: 'Collect the signed codes of conduct',
    detail: 'Two team members still to sign before the prize is paid.',
    grantee: 'Coldwell Coders',
    on: 'grant',
    due: 2,
    who: 'programme_manager',
    done: false,
  },
  {
    title: 'Send the visit report to the board secretary',
    detail: '',
    grantee: 'Low Fellgate Young Carers',
    on: 'grant',
    due: -12,
    who: 'programme_manager',
    done: true,
  },
  {
    title: 'Check the latest accounts are filed',
    detail: 'The Charity Commission shows the accounts as overdue.',
    grantee: 'Brantmoor Women’s Network',
    on: 'organisation',
    due: 10,
    who: 'due_diligence_officer',
    done: false,
  },
  {
    title: 'Confirm the new treasurer’s identity',
    detail: 'The network changed treasurer in October.',
    grantee: 'Brantmoor Digital Den',
    on: 'organisation',
    due: -1,
    who: 'due_diligence_officer',
    done: false,
  },
] as const;

async function writeTasks(writer: PartWriter, ids: Ids): Promise<void> {
  const { insert, tenantId } = writer;
  for (const task of TASKS) {
    const member = writer.member(task.who);
    const link =
      task.on === 'grant' ? ids.grant.get(task.grantee) : ids.organisation.get(task.grantee);
    if (link === undefined) continue;
    const taskId = await insert('app.task', {
      tenant_id: tenantId,
      title: task.title,
      detail: task.detail,
      status: task.done ? 'done' : 'open',
      assignee_id: member,
      due_on: day(task.due),
      done_at: task.done ? new Date() : null,
      done_by: task.done ? member : null,
      created_by: member,
      updated_by: member,
    });
    if (task.on === 'grant') {
      await insert('grants.application_task', {
        tenant_id: tenantId,
        task_id: taskId,
        application_id: link,
      });
    } else {
      await insert('crm.organisation_task', {
        tenant_id: tenantId,
        task_id: taskId,
        organisation_id: link,
      });
    }
  }
}

/** Person or organisation, kind, organisation, starting this many days ago. */
const RELATIONSHIPS = [
  ['Derek Pattinson', 'person', 'trustee', 'Hollinsea Men’s Shed', -900],
  ['Claire Dobson', 'person', 'staff_member', 'Brantmoor Women’s Network', -1400],
  ['Jordan Heslop', 'person', 'trustee', 'Brantmoor Women’s Network', -300],
  ['Brantmoor Women’s Network', 'organisation', 'partner', 'Brantmoor Digital Den', -500],
  [
    'Oakhanger Vale Young Carers',
    'organisation',
    'network_member',
    'Low Fellgate Young Carers',
    -2000,
  ],
] as const;

async function writeRelationships(writer: PartWriter, ids: Ids): Promise<void> {
  const { insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  for (const [from, fromKind, kind, to, since] of RELATIONSHIPS) {
    const fromId = fromKind === 'person' ? ids.person.get(from) : ids.organisation.get(from);
    const toId = ids.organisation.get(to);
    if (fromId === undefined || toId === undefined) continue;
    await insert('crm.relationship', {
      tenant_id: tenantId,
      kind,
      from_party_id: fromId,
      from_kind: fromKind,
      to_party_id: toId,
      to_kind: 'organisation',
      starts_on: day(since),
      created_by: manager,
      updated_by: manager,
    });
  }
}

const options = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([value, label]) => ({ value, label }));

const BANK = [
  {
    topic: 'About your organisation',
    question: {
      id: 'f_bankincome',
      type: 'number',
      label: 'What was your organisation’s total income in its last financial year, in pounds?',
      required: true,
      classification: 'internal',
      wholeNumber: true,
      min: 0,
      max: 100_000_000,
    },
  },
  {
    topic: 'About your organisation',
    question: {
      id: 'f_bankvolunteers',
      type: 'number',
      label: 'How many volunteers give their time to your organisation each month?',
      required: false,
      classification: 'internal',
      wholeNumber: true,
      min: 0,
      max: 100_000,
    },
  },
  {
    topic: 'Who benefits',
    question: {
      id: 'f_bankarea',
      type: 'single_choice',
      label: 'Where do most of the people you work with live?',
      required: true,
      classification: 'internal',
      options: options([
        ['hollinsea', 'Hollinsea town'],
        ['coast', 'The coastal villages'],
        ['fells', 'The fell villages'],
        ['across', 'Across the whole area'],
      ]),
    },
  },
  {
    topic: 'Safeguarding',
    question: {
      id: 'f_banksafeguarding',
      type: 'yes_no',
      label: 'Do you have a safeguarding policy your trustees have reviewed in the last year?',
      required: true,
      classification: 'internal',
    },
  },
  {
    topic: 'Learning',
    question: {
      id: 'f_banklearning',
      type: 'long_text',
      label: 'What is one thing that did not go to plan, and what did you change because of it?',
      required: true,
      classification: 'internal',
      maxWords: 250,
    },
  },
] as const;

async function writeQuestionBank(writer: PartWriter): Promise<void> {
  const { insert, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  for (const { topic, question } of BANK) {
    // The API reads a banked question back as a form question: fail here, not there.
    fieldSchema.parse(question);
    await insert('app.question_bank', {
      tenant_id: tenantId,
      question: JSON.stringify(question),
      question_type: question.type,
      label: question.label,
      topic,
      created_by: admin,
      updated_by: admin,
    });
  }
}

export async function writeDepth(writer: PartWriter): Promise<void> {
  const ids = await lookUp(writer);
  await writeRisks(writer, ids);
  await writePartners(writer, ids);
  await writeEvents(writer, ids);
  await writeTemplates(writer);
  await writeTasks(writer, ids);
  await writeRelationships(writer, ids);
  await writeQuestionBank(writer);
}
