// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Five years of the demo funder's past grant-making (issue 176), written
// after the hand-made records so the lists, charts and dashboards have
// something to show: the Neighbourhood Fund, closed now, with twenty
// quarterly rounds, about 2,800 applications from 2,500 organisations and
// 3,000 people, every decision sent, and about 600 grants with their
// payments, end of grant reports and, for the finished ones, closeouts. The
// trustees approved each round's awards at a meeting, and each round opened
// with a mailing to everyone who had agreed to hear about funding.
//
// Made-up data only: the names come from the volume scenario's hand-written
// lists (names.ts), the postcodes are fictional and the addresses end in
// .example. The same rows come out on every run, from a fixed seed, with
// every date counted back from the day the seed runs. The archive's people
// have no accounts: they applied in the past and sign in nowhere, so the
// programme manager stands for them where a row must name a member, as when
// staff bring old records over from another system. Rows go in
// many to a statement (bulk.ts), so the demo's nightly reset stays quick.

import { randomUUID } from 'node:crypto';

import { parseDefinition } from '@pixel-scientists/domain/forms';
import { dateFormatOf, numberFormatOf } from '@pixel-scientists/domain/platform';

import { insertRows } from '../../bulk.ts';
import { costItems, projects } from '../../names.ts';
import { generator, organisationsOf, peopleOf, templates, volumeForm } from '../../volume.ts';
import type { VolumeOrganisation } from '../../volume.ts';
import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';
import { bankedField } from './questions.ts';

const SEED = 20_261_215;
const DAY = 86_400_000;
/** How many rounds, a quarter apart, the last closing about four months before the seed runs. */
export const ARCHIVE_ROUNDS = 20;
const AWARD_MIN = 1_000;
const AWARD_MAX = 15_000;

type Row = Readonly<Record<string, unknown>>;
type Random = () => number;

const pick = <T>(random: Random, list: readonly T[]): T =>
  list[Math.floor(random() * list.length)] as T;
const between = (random: Random, low: number, high: number) =>
  low + Math.floor(random() * (high - low + 1));

const dateOf = (time: Date) => time.toISOString().slice(0, 10);
const pounds = (amount: number) => ({ amountMinor: amount * 100, currency: 'GBP' });

/** One past round: when it opened and closed, and how many applied. */
export interface ArchiveRound {
  readonly title: string;
  readonly opensAt: Date;
  readonly closesAt: Date;
  readonly applications: number;
}

/** The season a month falls in, January first, as the rounds are named. */
const seasons = [
  'Winter',
  'Winter',
  'Spring',
  'Spring',
  'Spring',
  'Summer',
  'Summer',
  'Summer',
  'Autumn',
  'Autumn',
  'Autumn',
  'Winter',
] as const;

/** The rounds, oldest first: each opens on the first of a quarter's month and runs six weeks. */
export function archiveRounds(now = new Date()): ArchiveRound[] {
  const random = generator(SEED);
  // The last round opened in the quarter that began about six months ago.
  const lastOpens = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6, 1, 9));
  return Array.from({ length: ARCHIVE_ROUNDS }, (_, index) => {
    const back = (ARCHIVE_ROUNDS - 1 - index) * 3;
    const opensAt = new Date(
      Date.UTC(lastOpens.getUTCFullYear(), lastOpens.getUTCMonth() - back, 1, 9),
    );
    const season = seasons[opensAt.getUTCMonth()] ?? 'Spring';
    return {
      title: `${season} ${String(opensAt.getUTCFullYear())}`,
      opensAt,
      closesAt: new Date(opensAt.getTime() + 42 * DAY + 8 * 3_600_000),
      applications: between(random, 120, 165),
    };
  });
}

/** Answers to the archive's form: a project, what it will do, and a budget that adds up to the ask. */
function answersFor(random: Random) {
  const [title, what] = pick(random, projects);
  const total = between(random, AWARD_MIN / 100, AWARD_MAX / 100) * 100;
  const rows = between(random, 1, 3);
  const items = [...costItems].sort(() => random() - 0.5).slice(0, rows);
  const costs = items.map((_, index) =>
    index < rows - 1 ? Math.floor(total / rows / 10) * 10 : 0,
  );
  costs[rows - 1] = total - costs.reduce((sum, cost) => sum + cost, 0);
  return {
    total,
    lines: items.map((item, index) => [item, (costs[index] ?? 0) * 100] as const),
    answers: {
      f_local: true,
      f_title: title,
      f_summary: `We will ${what}. Local people asked for this at our open meetings, and our volunteers will run it.`,
      f_amount: pounds(total),
      f_budget: items.map((item, index) => ({ c_item: item, c_cost: pounds(costs[index] ?? 0) })),
    },
  };
}

const AREAS = ['hollinsea', 'coast', 'fells', 'across'] as const;

/**
 * Answers to the banked questions. Over five years more groups work right
 * across the area, volunteers grow, and safeguarding policies become the
 * norm, so comparing rounds shows a change worth seeing.
 */
function aboutYourGroup(random: Random, roundIndex: number) {
  const later = roundIndex / (ARCHIVE_ROUNDS - 1);
  const across = random() < 0.1 + 0.25 * later;
  return {
    f_bankarea: across ? 'across' : pick(random, AREAS.slice(0, 3)),
    f_bankvolunteers: between(random, 2, 12 + Math.round(18 * later)),
    f_banksafeguarding: random() < 0.6 + 0.35 * later,
  };
}

/** What a past round came to, for the board that approved it and the mailing that opened it. */
interface Decided {
  readonly round: ArchiveRound;
  readonly decidedAt: Date;
  sent: number;
  awards: number;
  awardedMinor: number;
}

type Bulk = (table: string, rows: readonly Row[]) => Promise<void>;

const money = (minor: number) =>
  numberFormatOf({
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 0,
  }).format(minor / 100);

/**
 * The trustees' meetings that approved each round's awards, from the day the
 * chair joined up to the hand-made autumn meeting (tools.ts): the agenda,
 * one decision with the board's count, and minutes approved at the next.
 */
async function writeBoards(writer: PartWriter, decided: readonly Decided[], bulk: Bulk) {
  const { client, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  const { rows: boards } = await client.query<{ id: string; founded: Date }>(
    `SELECT b.id, min(m.started_on)::timestamptz AS founded
       FROM governance.board b JOIN governance.board_member m ON m.board_id = b.id
      WHERE b.name = 'Board of trustees' GROUP BY b.id`,
  );
  const board = boards[0];
  if (board === undefined) return;
  const { rows: members } = await client.query<{ started: Date }>(
    'SELECT started_on::timestamptz AS started FROM governance.board_member WHERE board_id = $1',
    [board.id],
  );
  const by = { created_by: admin, updated_by: admin };
  const held = decided.filter(
    ({ decidedAt }) => decidedAt > board.founded && decidedAt.getTime() < Date.now() - 100 * DAY,
  );
  const meetings: Row[] = [];
  const agenda: Row[] = [];
  const decisions: Row[] = [];
  const approvals: [string, Date][] = [];
  for (const [index, { round, decidedAt, sent, awards, awardedMinor }] of held.entries()) {
    const id = randomUUID();
    const called = new Date(decidedAt.getTime() - 14 * DAY);
    const present = members.filter(({ started }) => started <= decidedAt).length;
    meetings.push({
      id,
      tenant_id: tenantId,
      board_id: board.id,
      title: `${round.title} board meeting`,
      held_on: dateOf(decidedAt),
      location: 'Hollinsea Town Hall, committee room 2',
      status: 'held',
      minutes: `${present === 1 ? 'One trustee was' : `${String(present)} trustees were`} present. No new interests were declared.\n\nThe minutes of the last meeting were agreed.\n\nThe programme manager presented the panel’s recommendations for the Neighbourhood Fund, ${round.title}: ${String(awards)} awards from ${String(sent)} applications, totalling ${money(awardedMinor)}. Trustees approved them as recommended.\n\nThere was no other business.`,
      created_at: called,
      updated_at: new Date(decidedAt.getTime() + 2 * DAY),
      ...by,
    });
    for (const [position, [title, notes]] of [
      ['Apologies and declarations of interest', ''],
      ['Minutes of the last meeting', ''],
      [
        `Neighbourhood Fund, ${round.title}: awards`,
        'The panel’s recommendations, with the shortlist.',
      ],
      ['Any other business', ''],
    ].entries()) {
      agenda.push({
        id: randomUUID(),
        tenant_id: tenantId,
        meeting_id: id,
        position,
        title,
        notes,
        created_at: called,
      });
    }
    decisions.push({
      id: randomUUID(),
      tenant_id: tenantId,
      board_id: board.id,
      meeting_id: id,
      title: `Neighbourhood Fund, ${round.title}: awards`,
      body: `To make ${String(awards)} awards totalling ${money(awardedMinor)}, as the panel recommends.`,
      outcome: 'Approved',
      decided_on: dateOf(decidedAt),
      votes_for: present,
      votes_against: 0,
      votes_abstained: 0,
      created_at: new Date(decidedAt.getTime() + DAY),
      updated_at: new Date(decidedAt.getTime() + DAY),
      ...by,
    });
    const next = held[index + 1]?.decidedAt ?? new Date(decidedAt.getTime() + 90 * DAY);
    approvals.push([id, next]);
  }
  await backdated(
    client,
    [
      ['governance.meeting', 'set_created_at'],
      ['governance.meeting', 'set_updated_at'],
      ['governance.agenda_item', 'set_created_at'],
      ['governance.decision_record', 'set_created_at'],
      ['governance.decision_record', 'set_updated_at'],
      ['governance.meeting', 'keep_approved'],
    ],
    async () => {
      await bulk('governance.meeting', meetings);
      await bulk('governance.agenda_item', agenda);
      await bulk('governance.decision_record', decisions);
      // Approved last: approved minutes freeze the meeting and all it holds.
      await client.query(
        `UPDATE governance.meeting m
            SET minutes_approved_at = a.at, minutes_approved_by = $3, updated_at = a.at
           FROM unnest($1::uuid[], $2::timestamptz[]) AS a(id, at)
          WHERE m.id = a.id`,
        [approvals.map(([id]) => id), approvals.map(([, at]) => at), admin],
      );
    },
  );
}

/**
 * A mailing for each round as it opened, to everyone who had agreed by then
 * to hear about future funding: a third of the archive's people, each from a
 * day in its first year. A few addresses bounce.
 */
async function writeMailings(
  writer: PartWriter,
  decided: readonly Decided[],
  people: readonly string[],
  random: Random,
  bulk: Bulk,
) {
  const { client, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const first = decided[0]?.round.opensAt.getTime() ?? Date.now();
  const agreed = people
    .filter(() => random() < 0.12)
    .map((person) => ({ person, on: new Date(first - 30 * DAY + random() * 400 * DAY) }));
  await bulk(
    'party.consent',
    agreed.map(({ person, on }) => ({
      id: randomUUID(),
      tenant_id: tenantId,
      person_id: person,
      purpose: 'future_funding',
      channel: 'email',
      state: 'given',
      privacy_notice_version: '1.0',
      source: 'staff',
      recorded_at: on,
      recorded_by: manager,
    })),
  );
  const mailings: Row[] = [];
  const deliveries: Row[] = [];
  for (const { round } of decided) {
    const id = randomUUID();
    const queued = new Date(round.opensAt.getTime() + 2 * 3_600_000);
    const completed = new Date(queued.getTime() + 6 * 60_000);
    mailings.push({
      id,
      tenant_id: tenantId,
      name: `Neighbourhood Fund ${round.title} open`,
      subject: `The Neighbourhood Fund is open: ${round.title}`,
      body: `Hello,\n\nThe ${round.title} round of the Neighbourhood Fund is open until ${dateFormatOf({ day: 'numeric', month: 'long', timeZone: 'Europe/London' }).format(round.closesAt)}. We are offering grants of £1,000 to £15,000 to community groups across the area.\n\nYou can read the guidance and start an application on our website, or reply to this message and one of the team will ring you.\n\nHollinsea Community Foundation`,
      audience_kind: 'everyone',
      purpose: 'future_funding',
      state: 'sent',
      queued_at: queued,
      queued_by: manager,
      completed_at: completed,
      created_at: new Date(queued.getTime() - 3 * DAY),
      created_by: manager,
      updated_at: completed,
      updated_by: manager,
    });
    for (const { person, on } of agreed) {
      if (on > queued) continue;
      const failed = random() < 0.02;
      deliveries.push({
        id: randomUUID(),
        tenant_id: tenantId,
        mailing_id: id,
        person_id: person,
        state: failed ? 'failed' : 'sent',
        code: failed ? 'rejected' : null,
        attempted_at: new Date(queued.getTime() + random() * 5 * 60_000),
        created_at: queued,
        updated_at: completed,
      });
    }
  }
  await backdated(
    client,
    [
      ['engage.mailing', 'set_created_at'],
      ['engage.mailing', 'set_updated_at'],
      ['engage.delivery', 'set_created_at'],
      ['engage.delivery', 'set_updated_at'],
      // A seeded mailing was sent in the past, with its outcomes as they fell.
      ['engage.delivery', 'check_delivery_mailing'],
    ],
    async () => {
      await bulk('engage.mailing', mailings);
      await bulk('engage.delivery', deliveries);
    },
  );
}

/**
 * The volume scenario types some groups a second time in lower case, for the
 * search for duplicates to find. In a demo that reads as a mistake of ours, so
 * here the second is the same group with "The" in front of its name.
 */
export function tidied(organisations: readonly VolumeOrganisation[]): VolumeOrganisation[] {
  const typed = new Map(
    organisations
      .filter(({ name }) => name !== name.toLowerCase())
      .map(({ name }) => [name.toLowerCase(), name]),
  );
  return organisations.map((organisation) => {
    const original = typed.get(organisation.name);
    return original === undefined ? organisation : { ...organisation, name: `The ${original}` };
  });
}

export async function writeArchive(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const ids: Record<string, string[]> = {};
  const bulk = (table: string, rows: readonly Row[]) => insertRows(client, table, rows, ids);
  const random = generator(SEED + 1);
  const now = Date.now();

  // The people and organisations who applied: everyone CRM lists beside the hand-made groups.
  const organisations = tidied(organisationsOf(random)).map((organisation) => ({
    organisation,
    party: randomUUID(),
  }));
  const people = peopleOf(random, `archive.${writer.tenant.slug}`).map((person) => ({
    person,
    party: randomUUID(),
  }));
  await bulk('party.party', [
    ...organisations.map(({ party }) => ({ id: party, tenant_id: tenantId, kind: 'organisation' })),
    ...people.map(({ party }) => ({ id: party, tenant_id: tenantId, kind: 'person' })),
  ]);
  await bulk(
    'party.organisation',
    organisations.map(({ organisation, party }) => ({
      id: party,
      tenant_id: tenantId,
      name: organisation.name,
      legal_form: organisation.legalForm,
      address_line1: organisation.addressLine1,
      address_town: organisation.town,
      address_postcode: organisation.postcode,
    })),
  );
  await bulk(
    'party.organisation_identifier',
    organisations.flatMap(({ organisation, party }) =>
      organisation.identifiers.map(({ scheme, identifier }) => ({
        id: randomUUID(),
        tenant_id: tenantId,
        organisation_id: party,
        scheme,
        identifier,
      })),
    ),
  );
  await bulk(
    'party.person',
    people.map(({ person, party }) => ({
      id: party,
      tenant_id: tenantId,
      given_name: person.givenName,
      family_name: person.familyName,
      email: person.email,
      phone: person.phone,
    })),
  );
  await bulk(
    'party.relationship',
    people.flatMap(({ person, party }) =>
      person.contactFor.map((index) => ({
        id: randomUUID(),
        tenant_id: tenantId,
        type: 'contact_for',
        subject_id: party,
        subject_kind: 'person',
        object_id: organisations[index]?.party,
        object_kind: 'organisation',
      })),
    ),
  );
  // Each organisation applies through its first contact.
  const contactOf = new Map<number, string>();
  people.forEach(({ person, party }) => {
    for (const index of person.contactFor) if (!contactOf.has(index)) contactOf.set(index, party);
  });

  // The programme, closed now, with its outcome emails and its rounds.
  const programmeId = await insert('grants.programme', {
    tenant_id: tenantId,
    title: 'Neighbourhood Fund',
    summary: 'Grants of £1,000 to £15,000 for community groups across the area.',
    description:
      'The foundation’s open programme from its first five years: small grants for village halls, clubs, food banks and the groups that keep neighbourhoods going. It has closed, and its grants are finishing.',
    status: 'closed',
    kind: 'grant',
  });
  for (const [outcome, { subject, body }] of Object.entries(templates)) {
    await insert('grants.email_template_version', {
      tenant_id: tenantId,
      programme_id: programmeId,
      outcome,
      version: 1,
      subject,
      body,
      purpose: 'transactional',
    });
  }
  // The archive form also asks three questions from the funder's question
  // bank, so the bank can compare their answers across the twenty rounds.
  const form = volumeForm(AWARD_MIN, AWARD_MAX);
  const definition = parseDefinition({
    ...form,
    sections: [
      ...form.sections,
      {
        id: 's_about',
        title: 'About your group',
        fields: ['f_bankarea', 'f_bankvolunteers', 'f_banksafeguarding'].map(bankedField),
      },
    ],
  });
  // Its own stream, so the rest of the archive comes out as it always has.
  const bankRandom = generator(SEED + 2);
  // Its own stream as well, so where an application stopped moves nothing else.
  const stageRandom = generator(SEED + 3);
  // And who was paid, or reported, on time.
  const timeRandom = generator(SEED + 4);
  if (!definition.success) throw new Error('The archive form is not a valid form.');

  const applications: Row[] = [];
  const checks: Row[] = [];
  const moves: Row[] = [];
  const decisions: Row[] = [];
  const payments: Row[] = [];
  const reports: Row[] = [];
  /** What became of each report that was sent, whose message names its conversation, which names it. */
  const sentReports: Row[] = [];
  const closeouts: Row[] = [];
  const budgetLines: Row[] = [];
  const decided: Decided[] = [];
  const threads: Row[] = [];
  const threadLinks: Row[] = [];
  const messages: Row[] = [];

  for (const [roundIndex, round] of archiveRounds(new Date(now)).entries()) {
    const roundId = await insert('grants.round', {
      tenant_id: tenantId,
      programme_id: programmeId,
      title: round.title,
      opens_at: round.opensAt,
      closes_at: round.closesAt,
      timezone: 'Europe/London',
      // About what a round of this size awards, so the dashboards show most of each budget spent.
      budget_minor: 20 * AWARD_MAX * 100,
      award_min_minor: AWARD_MIN * 100,
      award_max_minor: AWARD_MAX * 100,
      late_policy: 'refuse',
    });
    const stages: string[] = [];
    for (const [position, name] of ['Intake', 'Assessment', 'Decision'].entries()) {
      stages.push(
        await insert('grants.stage', {
          tenant_id: tenantId,
          round_id: roundId,
          name,
          position: position + 1,
        }),
      );
    }
    const formVersion = await insert('grants.form_version', {
      tenant_id: tenantId,
      round_id: roundId,
      version: 1,
      status: 'published',
      definition: definition.data,
      published_at: new Date(round.opensAt.getTime() - DAY),
      published_by: manager,
      created_at: new Date(round.opensAt.getTime() - 8 * DAY),
      updated_at: new Date(round.opensAt.getTime() - DAY),
    });
    const span = round.closesAt.getTime() - round.opensAt.getTime();
    const decidedAt = new Date(round.closesAt.getTime() + 35 * DAY);
    const releasedAt = new Date(decidedAt.getTime() + DAY);
    const applied = new Set<number>();
    const summary = { round, decidedAt, sent: 0, awards: 0, awardedMinor: 0 };
    decided.push(summary);
    for (let n = 0; n < round.applications; n += 1) {
      // An organisation applies to a round at most once.
      let index = between(random, 0, organisations.length - 1);
      while (applied.has(index)) index = (index + 1) % organisations.length;
      applied.add(index);
      const organisation = organisations[index];
      const applicant = contactOf.get(index);
      if (organisation === undefined || applicant === undefined) continue;
      const { total, answers: projectAnswers, lines } = answersFor(random);
      const answers = { ...projectAnswers, ...aboutYourGroup(bankRandom, roundIndex) };
      const startedAt = new Date(round.opensAt.getTime() + random() * span * 0.6);
      const submittedAt = new Date(
        startedAt.getTime() + random() * (round.closesAt.getTime() - startedAt.getTime()),
      );
      // About one in five is funded, a few go on the waiting list, and the rest are declined.
      const roll = random();
      const outcome = roll < 0.22 ? 'accepted' : roll < 0.26 ? 'waitlisted' : 'declined';
      // A declined application stops where it was turned down, most of them before the panel.
      const stopped = stageRandom();
      const reached = outcome !== 'declined' || stopped > 0.75 ? 3 : stopped > 0.3 ? 2 : 1;
      const id = randomUUID();
      summary.sent += 1;
      applications.push({
        id,
        tenant_id: tenantId,
        round_id: roundId,
        form_version_id: formVersion,
        applicant_person_id: applicant,
        organisation_id: organisation.party,
        status: 'submitted',
        answers: JSON.stringify(answers),
        stage_id: stages[reached - 1],
        submitted_at: submittedAt,
        submitted_late: false,
        created_at: startedAt,
        updated_at: submittedAt,
      });
      checks.push({
        id: randomUUID(),
        tenant_id: tenantId,
        application_id: id,
        form_version_id: formVersion,
        outcome: 'eligible',
        stopping_field_id: null,
        checked_at: startedAt,
        checked_by: manager,
      });
      for (const [s, stage] of stages.slice(0, reached).entries()) {
        moves.push({
          id: randomUUID(),
          tenant_id: tenantId,
          round_id: roundId,
          application_id: id,
          from_stage_id: s === 0 ? null : stages[s - 1],
          to_stage_id: stage,
          moved_at: s === 0 ? submittedAt : new Date(round.closesAt.getTime() + s * 14 * DAY),
          moved_by: manager,
        });
      }

      const award =
        outcome === 'accepted'
          ? Math.round((total * between(random, 80, 100)) / 10_000) * 10_000
          : null;
      decisions.push({
        id: randomUUID(),
        tenant_id: tenantId,
        application_id: id,
        outcome,
        amount_minor: award,
        currency: award === null ? null : 'GBP',
        recorded_at: decidedAt,
        recorded_by: manager,
        released_at: releasedAt,
        released_by: manager,
      });
      // The budget as staff keyed it in from the form: what was planned, and for a grant what was contracted.
      const contracted =
        award === null
          ? lines.map(() => null)
          : lines.map(([, planned], index) =>
              index === lines.length - 1
                ? null
                : Math.round((planned * award) / (total * 100) / 100) * 100,
            );
      if (award !== null) {
        contracted[lines.length - 1] =
          award - contracted.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      }
      for (const [position, [category, planned]] of lines.entries()) {
        budgetLines.push({
          id: randomUUID(),
          tenant_id: tenantId,
          application_id: id,
          category,
          year: submittedAt.getUTCFullYear(),
          quarter: null,
          planned_minor: planned,
          contracted_minor: contracted[position] ?? null,
          actual_minor: null,
          position: position + 1,
          created_by: manager,
        });
      }
      if (award === null) continue;
      summary.awards += 1;
      summary.awardedMinor += award;

      // Paid in one go up to £5,000, otherwise 60% at the start and the rest six months on.
      const firstDue = new Date(releasedAt.getTime() + 21 * DAY);
      const instalments =
        award <= 500_000
          ? [[award, firstDue]]
          : [
              [Math.round((award * 0.6) / 100) * 100, firstDue],
              [
                award - Math.round((award * 0.6) / 100) * 100,
                new Date(firstDue.getTime() + 182 * DAY),
              ],
            ];
      let paid = 0;
      for (const [position, [amount, due]] of (instalments as [number, Date][]).entries()) {
        // Most are paid in the week before they are due, and about one in five a few days after.
        const isPaid = due.getTime() + 3 * DAY < now;
        if (isPaid) between(random, 1, 5);
        const days = timeRandom() < 0.8 ? -between(timeRandom, 1, 7) : between(timeRandom, 1, 3);
        const paidOn = isPaid ? new Date(due.getTime() + days * DAY) : null;
        if (paidOn !== null) paid += amount;
        payments.push({
          id: randomUUID(),
          tenant_id: tenantId,
          application_id: id,
          due_on: dateOf(due),
          amount_minor: amount,
          basis: 'liability',
          condition: '',
          paid_on: paidOn === null ? null : dateOf(paidOn),
          position: position + 1,
          created_at: releasedAt,
          created_by: manager,
        });
      }

      // The end of grant report, a year on: reviewed long since, or waiting, or late.
      const reportDue = new Date(releasedAt.getTime() + 365 * DAY);
      const daysPast = (now - reportDue.getTime()) / DAY;
      const late = daysPast > 0 && daysPast < 120 && random() < 0.25;
      const state =
        daysPast < 0 || late ? 'due' : daysPast < 30 && random() < 0.5 ? 'submitted' : 'accepted';
      const sentAt =
        state === 'due'
          ? null
          : new Date(
              Math.min(
                reportDue.getTime() +
                  // About one in five came in after the day, by up to seven weeks.
                  (timeRandom() < 0.2 ? between(timeRandom, 2, 48) : 0) * DAY -
                  between(random, 0, 10) * DAY,
                now - DAY,
              ),
            );
      const reviewedAt =
        state === 'accepted' && sentAt !== null
          ? new Date(sentAt.getTime() + between(random, 3, 20) * DAY)
          : null;
      const reportId = randomUUID();
      const title = 'End of grant report';
      reports.push({
        id: reportId,
        tenant_id: tenantId,
        application_id: id,
        title,
        due_on: dateOf(reportDue),
        state: 'due',
        answers: JSON.stringify({}),
        created_at: releasedAt,
        created_by: manager,
      });
      // A sent report is the applicant's message in the report's own conversation, which staff have read once reviewed.
      if (sentAt !== null) {
        const thread = randomUUID();
        threads.push({
          id: thread,
          tenant_id: tenantId,
          subject: `Progress report: ${title}`,
          created_at: sentAt,
          staff_read_at: reviewedAt,
        });
        threadLinks.push({
          id: randomUUID(),
          tenant_id: tenantId,
          application_id: id,
          thread_id: thread,
          about: 'report',
          progress_report_id: reportId,
          created_at: sentAt,
        });
        const sentMessage = randomUUID();
        messages.push({
          id: sentMessage,
          tenant_id: tenantId,
          thread_id: thread,
          side: 'applicant',
          body: `Progress report sent: ${title}. The funder reads it under Progress reports.`,
          author_membership_id: null,
          author_person_id: applicant,
          created_at: sentAt,
        });
        sentReports.push({
          id: reportId,
          state,
          submitted_at: sentAt,
          submitted_message_id: sentMessage,
          reviewed_at: reviewedAt,
          reviewed_by: reviewedAt === null ? null : manager,
        });
      }

      // Paid in full, and its report read more than three weeks ago: closed.
      if (paid === award && reviewedAt !== null && now - reviewedAt.getTime() > 21 * DAY) {
        closeouts.push({
          id: randomUUID(),
          tenant_id: tenantId,
          application_id: id,
          award_minor: award,
          paid_minor: paid,
          released_minor: 0,
          underspend_minor: 0,
          closed_at: new Date(reviewedAt.getTime() + 14 * DAY),
          closed_by: manager,
        });
      }
    }
  }

  await bulk('grants.application', applications);
  await bulk('grants.eligibility_result', checks);
  await bulk('grants.stage_transition', moves);
  await bulk('grants.decision', decisions);
  await bulk('grants.budget_line', budgetLines);
  await bulk('grants.payment', payments);
  await bulk('grants.progress_report', reports);
  await backdated(
    client,
    [
      ['app.message_thread', 'set_created_at'],
      ['app.message', 'set_created_at'],
      ['grants.application_message', 'set_created_at'],
    ],
    async () => {
      await bulk('app.message_thread', threads);
      await bulk('grants.application_message', threadLinks);
      await bulk('app.message', messages);
    },
  );
  await client.query(
    `UPDATE grants.progress_report r
        SET state = s.state, submitted_at = s.submitted_at,
            submitted_message_id = s.submitted_message_id,
            reviewed_at = s.reviewed_at, reviewed_by = s.reviewed_by
       FROM jsonb_to_recordset($1::jsonb) AS s (
              id uuid, state text, submitted_at timestamptz, submitted_message_id uuid,
              reviewed_at timestamptz, reviewed_by uuid)
      WHERE r.id = s.id`,
    [JSON.stringify(sentReports)],
  );
  await bulk('grants.closeout', closeouts);

  await writeBoards(writer, decided, bulk);
  await writeMailings(
    writer,
    decided,
    people.map(({ party }) => party),
    random,
    bulk,
  );

  // Each archive application and released decision on its organisation's
  // timeline, as crm's worker adds them from grants' events for live ones.
  for (const [kind, sql] of [
    [
      'application_submitted',
      `SELECT a.organisation_id, a.submitted_at, 'grants.application', a.id
         FROM grants.application a
        WHERE a.tenant_id = $1 AND a.status <> 'draft' AND a.organisation_id IS NOT NULL`,
    ],
    [
      'decision_released',
      `SELECT a.organisation_id, d.released_at, 'grants.decision', d.id
         FROM grants.decision d
         JOIN grants.application a ON a.id = d.application_id
        WHERE d.tenant_id = $1 AND d.released_at IS NOT NULL AND a.organisation_id IS NOT NULL`,
    ],
  ] as const) {
    await client.query(
      `INSERT INTO crm.interaction
              (tenant_id, party_id, kind, occurred_at, source_module, source_entity_type, source_entity_id)
       SELECT $1, f.party_id, $2, f.occurred_at, 'grants', f.entity_type, f.entity_id
         FROM (${sql}) AS f (party_id, occurred_at, entity_type, entity_id)
       ON CONFLICT ON CONSTRAINT interaction_event DO NOTHING`,
      [tenantId, kind],
    );
  }
  ids['crm.interaction'] ??= [];

  // Planner statistics for the new rows, which autovacuum would gather later.
  for (const table of Object.keys(ids)) {
    await client.query(
      `ANALYZE ${table
        .split('.')
        .map((part) => client.escapeIdentifier(part))
        .join('.')}`,
    );
  }
}
