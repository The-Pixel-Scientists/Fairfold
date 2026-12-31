// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading one case, and lists of them. The policy has already settled that
// the member reaches the case in the address; each reading is recorded on
// the case itself, so whoever is on it can see who has read it.

import {
  PAGE_SIZE,
  type Assessment,
  type Case,
  type CaseCopy,
  type CaseOutcome,
  type CaseNote,
  type CasePage,
  type CaseQuery,
  type CaseState,
  type ClientChoices,
  type CopyExemption,
  type FlagLevel,
  type GoalState,
  type LookUp,
  type LookUpInput,
  type AppointmentState,
  type CaseAppointment,
  type NotePage,
  type OutcomeResult,
  type Person,
} from '../contracts/index.ts';
import { funderToday } from '@pixel-scientists/db';
import { projectedAnswers } from '@pixel-scientists/domain/api';
import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import { LANGUAGE, type RestrictionReason, searchPattern } from '@pixel-scientists/domain/platform';

import {
  casesDb,
  dayOf,
  iso,
  isoOrNull,
  type Args,
  type CaseContext,
  type CaseDependencies,
  type OfCase,
  type Tx,
} from './context.ts';
import {
  asRows,
  attention,
  casesFrom,
  count,
  listed,
  nameOf,
  toSummaries,
  within,
} from './rows.ts';

/** The case's own page never lists more than this of any one thing. */
const MOST = 500;

const REMINDER_STATES = { pending: 'waiting', sent: 'sent', failed: 'failed' } as const;

function toReminder(
  row: { readonly starts_at: Date; readonly status: string; readonly updated_at: Date } | undefined,
): CaseAppointment['reminder'] {
  if (row === undefined) return null;
  return {
    state: REMINDER_STATES[row.status as keyof typeof REMINDER_STATES],
    startsAt: iso(row.starts_at),
    at: iso(row.updated_at),
  };
}

export function readHandlers<Context extends CaseContext>(deps: CaseDependencies<Context>) {
  const { notFound } = deps;

  const people = async (tx: Tx, ids: readonly (string | null)[]) => {
    const names = await deps.memberNames(
      tx,
      ids.filter((id): id is string => id !== null),
    );
    return (id: string): Person => ({ id, name: names.get(id) ?? null });
  };

  /** Everything on a case but its notes, answers and history. */
  async function readCase(tx: Tx, context: Context, caseId: string): Promise<Case> {
    const today = await funderToday(tx);
    const db = casesDb(tx);
    const [row] = await asRows(casesFrom(tx).where('cases.case.id', '=', caseId), today).execute();
    if (row === undefined) throw notFound();
    const [summary] = await toSummaries(deps, tx, [row]);
    if (summary === undefined) throw notFound();

    const more = await db
      .selectFrom('cases.case')
      .select((eb) => [
        'referral_reason',
        'referral_source',
        'referrer',
        'referrer_contact',
        'referrer_organisation_id',
        'form_response_id',
        'end_reason',
        'end_summary',
        'restriction_reason',
        'updated_at',
        eb.cast<string | null>('opened_on', 'text').as('opened_on'),
        eb.cast<string | null>('closed_on', 'text').as('closed_on'),
        eb
          .selectFrom('cases.contact as n')
          .whereRef('n.case_id', '=', 'cases.case.id')
          .select((n) => n.cast<number>(n.fn.countAll(), 'integer').as('n'))
          .as('notes'),
        eb
          .selectFrom('cases.service as s')
          .whereRef('s.id', '=', 'cases.case.service_id')
          .select('s.reminder_days')
          .as('reminder_days'),
      ])
      .where('id', '=', caseId)
      .executeTakeFirstOrThrow();
    const client = await db
      .selectFrom('cases.client')
      .selectAll()
      .select((eb) => eb.cast<string | null>('born_on', 'text').as('born'))
      .where('id', '=', row.client_id)
      .executeTakeFirstOrThrow();

    const access = await db
      .selectFrom('cases.case_access')
      .select(['id', 'kind', 'membership_id', 'team_id', 'created_at'])
      .where('case_id', '=', caseId)
      .where('kind', '<>', 'break_glass')
      .orderBy('created_at')
      // A new case gets its team and whoever took it in at the same moment.
      .orderBy('team_id', (order) => order.asc().nullsLast())
      .orderBy('id')
      .execute();
    const goals = await db
      .selectFrom('cases.goal')
      .select((eb) => [
        'id',
        'updated_at',
        'title',
        'detail',
        'state',
        eb.cast<string | null>('due_on', 'text').as('due_on'),
        eb.cast<string | null>('ended_on', 'text').as('ended_on'),
      ])
      .where('case_id', '=', caseId)
      .orderBy('created_at')
      .orderBy('id')
      .limit(MOST)
      .execute();
    const actions = await db
      .selectFrom('cases.action')
      .select((eb) => [
        'id',
        'updated_at',
        'goal_id',
        'title',
        'done_by',
        'membership_id',
        'other_name',
        eb.cast<string | null>('due_on', 'text').as('due_on'),
        eb.cast<string | null>('done_on', 'text').as('done_on'),
      ])
      .where('case_id', '=', caseId)
      .orderBy('created_at')
      .orderBy('id')
      .limit(MOST)
      .execute();
    const appointments = await db
      .selectFrom('cases.appointment')
      .selectAll()
      .where('case_id', '=', caseId)
      .orderBy('starts_at', 'desc')
      .orderBy('id')
      .limit(MOST)
      .execute();
    const reminders = new Map(
      (
        await db
          .selectFrom('cases.appointment_reminder')
          .select(['appointment_id', 'starts_at', 'status', 'updated_at'])
          .where('case_id', '=', caseId)
          // One no longer wanted by the time it would have gone told them nothing.
          .where('status', '<>', 'skipped')
          // The one settled last: an appointment that moved back is reminded of its first time again.
          .orderBy('updated_at')
          .orderBy('id')
          .execute()
      ).map((one) => [one.appointment_id, one]),
    );
    const flags = await db
      .selectFrom('cases.flag')
      .select((eb) => [
        'id',
        'updated_at',
        'kind',
        'level',
        'detail',
        'created_at',
        'created_by',
        'ended_by',
        'end_note',
        eb.cast<string | null>('review_on', 'text').as('review_on'),
        eb.cast<string | null>('ended_on', 'text').as('ended_on'),
      ])
      .where('case_id', '=', caseId)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(MOST)
      .execute();
    const earlierFlags = await db
      .selectFrom('cases.earlier_flag')
      .select((eb) => [
        'id',
        'flag_id',
        'kind',
        'level',
        'detail',
        'created_at',
        'created_by',
        eb.cast<string | null>('review_on', 'text').as('review_on'),
      ])
      .where('case_id', '=', caseId)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(MOST)
      .execute();
    const documents = await db
      .selectFrom('cases.document')
      .select(['id', 'file_id', 'title', 'kind', 'created_at', 'created_by'])
      .where('case_id', '=', caseId)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(MOST)
      .execute();
    const assessments = await assessmentRows(tx, caseId).limit(MOST).execute();
    const outcomes = await db
      .selectFrom('cases.outcome')
      .select(['outcome_id', 'name', 'result', 'note'])
      .where('case_id', '=', caseId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const closings = await db
      .selectFrom('cases.earlier_closing')
      .select((eb) => [
        'id',
        dayOf(eb, 'closed_on').as('closed_on'),
        'reason',
        'summary',
        'outcomes',
      ])
      .where('case_id', '=', caseId)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(MOST)
      .execute();
    const copies = await db
      .selectFrom('cases.copy_request')
      .select((eb) => [
        'id',
        dayOf(eb, 'due_on').as('due_on'),
        'state',
        'exemption',
        'decided_at',
        'decided_by',
      ])
      .where('case_id', '=', caseId)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .execute();

    const teams = new Map((await deps.teams(tx)).map((team) => [team.id, team]));
    const named = await people(tx, [
      ...access.map(({ membership_id: member }) => member),
      ...access.flatMap(({ team_id: team }) => teams.get(team ?? '')?.members ?? []),
      ...actions.map(({ membership_id: member }) => member),
      ...appointments.map(({ membership_id: member }) => member),
      ...flags.flatMap((flag) => [flag.created_by, flag.ended_by]),
      ...earlierFlags.map(({ created_by: by }) => by),
      ...documents.map(({ created_by: by }) => by),
      ...assessments.map(({ created_by: by }) => by),
      ...copies.map(({ decided_by: by }) => by),
    ]);
    const files = await deps.files(
      tx,
      documents.map(({ file_id: file }) => file),
    );

    const { permissions, id: member } = context.membership;
    const inCrm = permissions.has('crm.records.read');
    const crmPerson =
      inCrm && client.person_id !== null
        ? (await deps.people(tx, [client.person_id])).get(client.person_id)
        : undefined;
    const partner =
      inCrm && more.referrer_organisation_id !== null
        ? (await deps.organisations(tx, [more.referrer_organisation_id])).get(
            more.referrer_organisation_id,
          )
        : undefined;
    const others = await within(casesFrom(tx), deps.reach(context, 'reachable'))
      .where('cases.case.client_id', '=', row.client_id)
      .where('cases.case.id', '<>', caseId)
      .select([
        'cases.case.id',
        'cases.case.reference',
        'cases.case.state',
        'cases.service.name as service',
      ])
      .orderBy('cases.case.referred_on', 'desc')
      .execute();
    const onIt = await isOnIt(tx, caseId);
    const erased = summary.erased;

    return {
      ...summary,
      client: erased
        ? null
        : {
            id: client.id,
            updatedAt: iso(client.updated_at),
            givenName: client.given_name,
            familyName: client.family_name,
            knownAs: client.known_as,
            pronouns: client.pronouns,
            bornOn: client.born,
            email: client.email,
            emailReminders: client.email_reminders,
            phone: client.phone,
            address: client.address,
            language: client.language,
            contactAdvice: client.contact_advice,
            emergencyContact: client.emergency_contact,
            person:
              crmPerson === undefined || client.person_id === null
                ? null
                : { id: client.person_id, name: crmPerson },
            otherCases: others.map((other) => ({
              id: other.id,
              reference: other.reference,
              service: other.service,
              state: other.state as CaseState,
            })),
          },
      updatedAt: iso(more.updated_at),
      reminderDays: more.reminder_days,
      reason: erased ? '' : more.referral_reason,
      source: more.referral_source,
      referrer: more.referrer,
      referrerContact: more.referrer_contact,
      referrerOrganisation:
        partner === undefined || more.referrer_organisation_id === null
          ? null
          : { id: more.referrer_organisation_id, name: partner },
      fromForm: more.form_response_id !== null,
      openedOn: more.opened_on,
      closedOn: more.closed_on,
      endReason: more.end_reason,
      endSummary: more.end_summary,
      restrictionReason: more.restriction_reason as RestrictionReason | null,
      on: access.map((entry) => {
        const team = entry.team_id === null ? undefined : teams.get(entry.team_id);
        return {
          id: entry.id,
          kind: entry.kind as 'assigned' | 'named',
          member: entry.membership_id === null ? null : named(entry.membership_id),
          team: entry.team_id === null ? null : { id: entry.team_id, name: team?.name ?? null },
          through: team?.inUse === true ? team.members.map((id) => named(id).name) : [],
          since: iso(entry.created_at),
        };
      }),
      goals: goals.map((goal) => ({
        id: goal.id,
        updatedAt: iso(goal.updated_at),
        title: goal.title,
        detail: goal.detail,
        state: goal.state as GoalState,
        dueOn: goal.due_on,
        endedOn: goal.ended_on,
        actions: actions
          .filter(({ goal_id: of }) => of === goal.id)
          .map((action) => ({
            id: action.id,
            updatedAt: iso(action.updated_at),
            title: action.title,
            doneBy: action.done_by as 'staff' | 'client' | 'other',
            member: action.membership_id === null ? null : named(action.membership_id),
            otherName: action.other_name,
            dueOn: action.due_on,
            doneOn: action.done_on,
          })),
      })),
      appointments: appointments.map((one) => ({
        id: one.id,
        updatedAt: iso(one.updated_at),
        kind: one.kind,
        startsAt: iso(one.starts_at),
        minutes: one.minutes,
        place: one.place,
        member: named(one.membership_id),
        note: one.note,
        state: one.state as AppointmentState,
        reminder: toReminder(reminders.get(one.id)),
      })),
      flags: flags.map((flag) => ({
        id: flag.id,
        updatedAt: iso(flag.updated_at),
        kind: flag.kind,
        level: flag.level as FlagLevel,
        detail: flag.detail,
        reviewOn: flag.review_on,
        raisedAt: iso(flag.created_at),
        raisedBy: named(flag.created_by),
        endedOn: flag.ended_on,
        endedBy: flag.ended_by === null ? null : named(flag.ended_by),
        endNote: flag.end_note,
        earlier: earlierFlags
          .filter(({ flag_id: of }) => of === flag.id)
          .map((said) => ({
            id: said.id,
            kind: said.kind,
            level: said.level as FlagLevel,
            detail: said.detail,
            reviewOn: said.review_on,
            changedAt: iso(said.created_at),
            changedBy: named(said.created_by),
          })),
      })),
      documents: documents.map((document) => ({
        id: document.id,
        title: document.title,
        kind: document.kind,
        file: files.get(document.file_id) ?? null,
        addedAt: iso(document.created_at),
        addedBy: named(document.created_by),
      })),
      assessments: assessments.map((one) => ({
        id: one.id,
        name: one.name,
        version: one.version,
        doneOn: one.done_on,
        finishedAt: isoOrNull(one.finished_at),
        by: named(one.created_by),
      })),
      outcomes: outcomes.map((outcome) => ({
        outcomeId: outcome.outcome_id,
        name: outcome.name,
        result: outcome.result as OutcomeResult,
        note: outcome.note,
      })),
      earlierClosings: closings.map((closing) => ({
        id: closing.id,
        closedOn: closing.closed_on,
        reason: closing.reason,
        summary: closing.summary,
        outcomes: closing.outcomes as CaseOutcome[],
      })),
      copyRequests: copies.map((copy) => ({
        id: copy.id,
        dueOn: copy.due_on,
        state: copy.state as 'waiting' | 'released' | 'withheld' | 'erased',
        exemption: copy.exemption as CopyExemption | null,
        decidedAt: isoOrNull(copy.decided_at),
        decidedBy: copy.decided_by === null ? null : named(copy.decided_by),
      })),
      noteCount: more.notes ?? 0,
      emergencyUntil:
        row.restricted && !onIt ? isoOrNull(await deps.grantEnds(tx, caseId, member)) : null,
      can: {
        work: onIt && !erased && permissions.has('cases.cases.write'),
        allocate: onIt && !erased && permissions.has('cases.cases.allocate'),
        restrict: onIt && !erased && permissions.has('cases.records.restrict'),
      },
    };
  }

  /** Each case found is told so in its own history, whether or not it is then opened. */
  async function lookUpCases({
    tx,
    context,
    input,
  }: Args<Context, { body: LookUpInput }>): Promise<LookUp> {
    const { reference, name, bornOn } = input.body;
    const found = await casesDb(tx)
      .selectFrom((eb) =>
        eb
          .fn<{ case_id: string; reference: string; service: string; state: string }>(
            'cases.look_up',
            [
              eb.val(reference === '' ? null : reference),
              eb.val(name === '' ? null : name.replaceAll(/\s+/gu, ' ')),
              eb.cast(eb.val(bornOn), 'date'),
            ],
          )
          .as('c'),
      )
      .selectAll()
      .execute();
    for (const { case_id: id } of found) {
      await context.audit.read({ action: 'cases.case.looked_up', entityId: id });
    }
    return {
      cases: found.map((one) => ({
        id: one.case_id,
        reference: one.reference,
        service: one.service,
        state: one.state as CaseState,
      })),
    };
  }

  /** Whether the member reaches the case without emergency access, so may change it. */
  const isOnIt = async (tx: Tx, caseId: string): Promise<boolean> =>
    (
      await casesDb(tx)
        .selectNoFrom((eb) =>
          eb.fn<boolean>('cases.reaches_case', [eb.val(caseId), eb.val(false)]).as('reaches'),
        )
        .executeTakeFirstOrThrow()
    ).reaches;

  const assessmentRows = (tx: Tx, caseId: string) =>
    casesDb(tx)
      .selectFrom('cases.assessment as a')
      .innerJoin('cases.assessment_version as v', 'v.id', 'a.version_id')
      .innerJoin('cases.assessment_form as f', 'f.id', 'v.form_id')
      .select((eb) => [
        'a.id',
        'a.finished_at',
        'a.created_by',
        'a.answers',
        'a.updated_at',
        'f.name',
        'v.version',
        'v.definition',
        eb.cast<string>('a.done_on', 'text').as('done_on'),
      ])
      .where('a.case_id', '=', caseId)
      .orderBy('a.done_on', 'desc')
      .orderBy('a.created_at', 'desc')
      .orderBy('a.id');

  type AssessmentRow = Awaited<ReturnType<ReturnType<typeof assessmentRows>['execute']>>[number];

  const toAssessment = (row: AssessmentRow, by: Person): Assessment => ({
    id: row.id,
    name: row.name,
    version: row.version,
    doneOn: row.done_on,
    finishedAt: isoOrNull(row.finished_at),
    by,
    updatedAt: iso(row.updated_at),
    definition: row.definition as FormDefinition,
    answers: projectedAnswers(
      row.definition as FormDefinition,
      row.answers as Answers,
      'respondent',
    ),
  });

  async function readAssessment(tx: Tx, caseId: string, id: string): Promise<Assessment> {
    const row = await assessmentRows(tx, caseId).where('a.id', '=', id).executeTakeFirst();
    if (row === undefined) throw notFound();
    return toAssessment(row, (await people(tx, [row.created_by]))(row.created_by));
  }

  const noteRows = (tx: Tx, caseId: string) =>
    casesDb(tx)
      .selectFrom('cases.contact as n')
      .selectAll('n')
      .select((eb) =>
        eb
          .selectFrom('cases.contact as c')
          .whereRef('c.corrects_id', '=', 'n.id')
          .whereRef('c.case_id', '=', 'n.case_id')
          .select('c.id')
          .orderBy('c.created_at', 'desc')
          .limit(1)
          .as('corrected_by_id'),
      )
      .where('n.case_id', '=', caseId);

  type NoteRow = Awaited<ReturnType<ReturnType<typeof noteRows>['execute']>>[number];

  async function toNotes(tx: Tx, rows: readonly NoteRow[]): Promise<CaseNote[]> {
    const named = await people(
      tx,
      rows.map(({ created_by: by }) => by),
    );
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      happenedAt: iso(row.happened_at),
      minutes: row.minutes,
      body: row.body,
      withClient: row.with_client,
      namesOthers: row.names_others,
      correctsId: row.corrects_id,
      correctedById: row.corrected_by_id,
      writtenAt: iso(row.created_at),
      writtenBy: named(row.created_by),
    }));
  }

  async function readNote(tx: Tx, caseId: string, id: string): Promise<CaseNote> {
    const [note] = await toNotes(tx, await noteRows(tx, caseId).where('n.id', '=', id).execute());
    if (note === undefined) throw notFound();
    return note;
  }

  // -------------------------------------------------------------- the routes

  async function getCase({ tx, context, input }: Args<Context, { params: OfCase }>) {
    const found = await readCase(tx, context, input.params.caseId);
    await context.audit.read({ action: 'cases.case.viewed', entityId: found.id });
    return found;
  }

  async function listCases({
    tx,
    context,
    input,
  }: Args<Context, { query: CaseQuery }>): Promise<CasePage> {
    const { view, state, serviceId, priority, only, q, sort = 'newest', cursor } = input.query;
    const today = await funderToday(tx);
    let found = within(casesFrom(tx), deps.reach(context, 'reachable'));
    if (view === 'mine') found = within(found, deps.reach(context, 'caseload'));
    if (state !== undefined) found = found.where('cases.case.state', '=', state);
    if (serviceId !== undefined) found = found.where('cases.case.service_id', '=', serviceId);
    if (priority !== undefined) found = found.where('cases.case.priority', '=', priority);
    if (only !== undefined) found = found.where((eb) => attention(eb, only, today));
    if (q !== undefined && q !== '') {
      const term = q.toLowerCase();
      found = found.where((eb) =>
        eb.or([
          eb(
            eb.fn('concat_ws', [
              eb.val(' '),
              'cases.client.given_name',
              'cases.client.family_name',
              'cases.client.known_as',
            ]),
            '~*',
            searchPattern(q),
          ),
          eb(
            eb.fn('strpos', [
              eb.fn('replace', ['cases.case.reference', eb.val('-'), eb.val('')]),
              eb.val(term.replaceAll('-', '').toUpperCase()),
            ]),
            '>',
            0,
          ),
        ]),
      );
    }
    const total = await count(found);
    let paged = found;
    if (cursor !== undefined) {
      const after = await within(casesFrom(tx), deps.reach(context, 'reachable'))
        .select((eb) => [
          'cases.case.id',
          eb.cast<string>('cases.case.referred_on', 'text').as('referred_on'),
          eb.fn<string>('lower', ['cases.client.family_name']).as('family'),
          eb.fn<string>('lower', ['cases.client.given_name']).as('given'),
        ])
        .where((eb) => eb(eb.cast<string>('cases.case.id', 'text'), '=', cursor))
        .executeTakeFirst();
      if (after === undefined) return { cases: [], total, nextCursor: null };
      paged = paged.where((eb) =>
        sort === 'name'
          ? eb.or([
              eb(eb.fn('lower', ['cases.client.family_name']), '>', after.family),
              eb.and([
                eb(eb.fn('lower', ['cases.client.family_name']), '=', after.family),
                eb.or([
                  eb(eb.fn('lower', ['cases.client.given_name']), '>', after.given),
                  eb.and([
                    eb(eb.fn('lower', ['cases.client.given_name']), '=', after.given),
                    eb('cases.case.id', '>', after.id),
                  ]),
                ]),
              ]),
            ])
          : eb.or([
              eb(
                'cases.case.referred_on',
                sort === 'newest' ? '<' : '>',
                eb.cast<Date>(eb.val(after.referred_on), 'date'),
              ),
              eb.and([
                eb('cases.case.referred_on', '=', eb.cast<Date>(eb.val(after.referred_on), 'date')),
                eb('cases.case.id', sort === 'newest' ? '<' : '>', after.id),
              ]),
            ]),
      );
    }
    const rows = asRows(paged, today);
    const sorted =
      sort === 'name'
        ? rows
            .orderBy((eb) => eb.fn('lower', ['cases.client.family_name']))
            .orderBy((eb) => eb.fn('lower', ['cases.client.given_name']))
            .orderBy('cases.case.id')
        : rows
            .orderBy('cases.case.referred_on', sort === 'newest' ? 'desc' : 'asc')
            .orderBy('cases.case.id', sort === 'newest' ? 'desc' : 'asc');
    const got = await sorted.limit(PAGE_SIZE + 1).execute();
    const page = got.slice(0, PAGE_SIZE);
    return {
      cases: await listed(deps, tx, context, page),
      total,
      nextCursor: got.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async function listCaseClients({
    tx,
    context,
    input,
  }: Args<Context, { query: { q: string } }>): Promise<ClientChoices> {
    const rows = await within(casesFrom(tx), deps.reach(context, 'reachable'))
      .where('cases.client.erased_at', 'is', null)
      .where((eb) =>
        eb(
          eb.fn('concat_ws', [
            eb.val(' '),
            'cases.client.given_name',
            'cases.client.family_name',
            'cases.client.known_as',
          ]),
          '~*',
          searchPattern(input.query.q),
        ),
      )
      .distinctOn('cases.client.id')
      .select((eb) => [
        'cases.client.id',
        'cases.client.given_name',
        'cases.client.family_name',
        'cases.client.known_as',
        eb.cast<string | null>('cases.client.born_on', 'text').as('born_on'),
        'cases.case.id as case_id',
        'cases.case.reference',
      ])
      .orderBy('cases.client.id')
      .orderBy('cases.case.referred_on', 'desc')
      .limit(200)
      .execute();
    const shown = rows
      .map((row) => ({ ...row, name: nameOf(row) }))
      .sort((a, b) => a.name.localeCompare(b.name, LANGUAGE))
      .slice(0, 20);
    for (const { case_id: id } of shown) {
      await context.audit.read({ action: 'cases.case.listed', entityId: id });
    }
    return {
      clients: shown.map((row) => ({
        id: row.id,
        name: row.name,
        bornOn: row.born_on,
        reference: row.reference,
      })),
    };
  }

  async function listCaseNotes({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; query: { cursor?: string | undefined } }>): Promise<NotePage> {
    const { caseId } = input.params;
    const { cursor } = input.query;
    let rows = noteRows(tx, caseId)
      .orderBy('n.happened_at', 'desc')
      .orderBy('n.id', 'desc')
      .limit(PAGE_SIZE + 1);
    if (cursor !== undefined) {
      rows = rows.where((eb) =>
        eb(
          eb.refTuple('n.happened_at', 'n.id'),
          '<',
          eb
            .selectFrom('cases.contact as c')
            .select(['c.happened_at', 'c.id'])
            .where((c) => c(c.cast<string>('c.id', 'text'), '=', cursor))
            .where('c.case_id', '=', caseId)
            .$asTuple('happened_at', 'id'),
        ),
      );
    }
    const found = await rows.execute();
    const page = found.slice(0, PAGE_SIZE);
    await context.audit.read({ action: 'cases.case.notes_viewed', entityId: caseId });
    return {
      notes: await toNotes(tx, page),
      nextCursor: found.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async function getCaseAssessment({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase & { assessmentId: string } }>): Promise<Assessment> {
    const { caseId, assessmentId } = input.params;
    const found = await readAssessment(tx, caseId, assessmentId);
    await context.audit.read({ action: 'cases.case.assessment_viewed', entityId: caseId });
    return found;
  }

  /** The file of one document, for the platform to send. The reading is recorded first. */
  async function openDocument({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase & { documentId: string } }>): Promise<string> {
    const { caseId, documentId } = input.params;
    const document = await casesDb(tx)
      .selectFrom('cases.document')
      .select('file_id')
      .where('id', '=', documentId)
      .where('case_id', '=', caseId)
      .executeTakeFirst();
    if (document === undefined) throw notFound();
    await context.audit.read({ action: 'cases.case.document_opened', entityId: caseId });
    return document.file_id;
  }

  async function getCaseCopy({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase }>): Promise<CaseCopy> {
    const { caseId } = input.params;
    const found = await readCase(tx, context, caseId);
    const notes = await toNotes(
      tx,
      await noteRows(tx, caseId).orderBy('n.happened_at').orderBy('n.id').execute(),
    );
    const assessments = await assessmentRows(tx, caseId).execute();
    const named = await people(
      tx,
      assessments.map(({ created_by: by }) => by),
    );
    await context.audit.read({ action: 'cases.case.copied', entityId: caseId });
    return {
      case: found,
      notes,
      assessments: assessments.map((row) => toAssessment(row, named(row.created_by))),
      madeAt: new Date().toISOString(),
    };
  }

  return {
    readCase,
    readNote,
    readAssessment,
    getCase,
    listCases,
    listCaseClients,
    lookUpCases,
    listCaseNotes,
    getCaseAssessment,
    openDocument,
    getCaseCopy,
  };
}
