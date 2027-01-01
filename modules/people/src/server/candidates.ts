// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Candidates as staff read and move them. A member who is shortlisting a job
// blind gets the same page with no name, no files and no answer that says
// who someone is; and nobody on a panel sees another member's scores for a
// candidate before they send their own.

import { fileTypes } from '@pixel-scientists/domain/files';
import { todayIn } from '@pixel-scientists/domain/platform';

import type {
  Candidate,
  CandidateChange,
  CandidateDocument,
  CandidateInput,
  CandidatePage,
  CandidateQuery,
  CandidateSummary,
  MoveCandidates,
  OfferStatus,
  PersonRecruitment,
  SalaryPeriod,
  Sheet,
  Step,
} from '../contracts/index.ts';
import { MET, blindTo, hiddenFrom, namesShown, shownAnswers } from './blind.ts';
import { clearingDay } from './clearing.ts';
import {
  beforeMoment,
  constraintOf,
  encodeCursor,
  helpers,
  iso,
  isoOrNull,
  PAGE,
  peopleDb,
  tenant,
  tenantOf,
  toMillisecond,
  unique,
  type Args,
  type PeopleContext,
  type PeopleDependencies,
  type PersonLabel,
  type Tx,
} from './context.ts';
import { candidateRows, holdCandidates, moving, tooFewScores, type CandidateRow } from './moves.ts';
import {
  doesStep,
  owesScores,
  panelAverage,
  readCriteria,
  readPanels,
  readSheets,
  stepAt,
  usedAt,
  weighted,
  type SheetRow,
} from './scores.ts';
import { firstStage, readLists, readRules, readStages } from './settings.ts';
import { holdVacancy, readVacancies } from './vacancies.ts';

export interface CandidateParams {
  readonly params: { readonly candidateId: string };
}

/** The files each candidate sent, oldest first. */
export async function readDocuments(
  tx: Tx,
  candidateIds: readonly string[],
): Promise<ReadonlyMap<string, readonly CandidateDocument[]>> {
  const found = new Map<string, CandidateDocument[]>();
  if (candidateIds.length === 0) return found;
  const rows = await peopleDb(tx)
    .selectFrom('people.document as d')
    .innerJoin('app.file as f', 'f.id', 'd.file_id')
    .innerJoin('people.list_item as i', 'i.id', 'd.item_id')
    .select([
      'd.candidate_id',
      'd.item_id',
      'i.name as item',
      'f.id',
      'f.name',
      'f.content_type',
      'f.size_bytes',
      'f.created_at',
    ])
    .where('d.candidate_id', 'in', [...candidateIds])
    .orderBy('d.created_at')
    .orderBy('d.id')
    .execute();
  for (const row of rows) {
    const type = fileTypes.find((known) => known === row.content_type);
    if (type === undefined) continue;
    found.set(row.candidate_id, [
      ...(found.get(row.candidate_id) ?? []),
      {
        id: row.id,
        name: row.name,
        type,
        bytes: Number(row.size_bytes),
        uploadedAt: iso(row.created_at),
        item: { id: row.item_id, name: row.item },
      },
    ]);
  }
  return found;
}

/** What each vacancy asks candidates to send, in the settings' order. */
export async function readWanted(tx: Tx, vacancyIds: readonly string[]) {
  if (vacancyIds.length === 0) return new Map<string, never[]>();
  const rows = await peopleDb(tx)
    .selectFrom('people.wanted_document as w')
    .innerJoin('people.list_item as i', 'i.id', 'w.item_id')
    .select(['w.vacancy_id', 'i.id', 'i.name', 'w.required'])
    .where('w.vacancy_id', 'in', unique(vacancyIds))
    .orderBy('i.position')
    .orderBy('i.id')
    .execute();
  return Map.groupBy(rows, (row) => row.vacancy_id);
}

/** Each wanted file, and whether the candidate has sent one. */
export const wantedState = (
  wanted: readonly { id: string; name: string; required: boolean }[],
  sent: readonly CandidateDocument[],
): Candidate['documentsWanted'] =>
  wanted.map(({ id, name, required }) => ({
    id,
    name,
    required,
    sent: sent.some((document) => document.item.id === id),
  }));

/** When each candidate reached the stage they are at. */
async function reached(tx: Tx, ids: readonly string[]): Promise<ReadonlyMap<string, Date>> {
  if (ids.length === 0) return new Map();
  const rows = await peopleDb(tx)
    .selectFrom('people.stage_move')
    .select((eb) => ['candidate_id', eb.fn.max('created_at').as('at')])
    .where('candidate_id', 'in', [...ids])
    .groupBy('candidate_id')
    .execute();
  return new Map(rows.map((row) => [row.candidate_id, row.at]));
}

/** The step a candidate's scores are shown for: the one they are at, or the last they were scored at. */
function shownStep(candidate: CandidateRow, sheets: readonly SheetRow[]): Step {
  const ended = candidate.kind === 'unsuccessful' || candidate.kind === 'withdrawn';
  return ended && sheets.some((sheet) => sheet.step === 'interview')
    ? 'interview'
    : stepAt(candidate.kind);
}

export function candidateReads(deps: PeopleDependencies) {
  async function summaries(
    tx: Tx,
    context: PeopleContext,
    rows: readonly CandidateRow[],
  ): Promise<CandidateSummary[]> {
    const ids = rows.map((row) => row.id);
    const vacancyIds = unique(rows.map((row) => row.vacancy_id));
    const blind = await blindTo(tx, context);
    const vacancies = await readVacancies(tx, vacancyIds);
    const names = await namesShown(deps, tx, blind, rows);
    const [since, sheets, criteria, panels, documents, wanted] = [
      await reached(tx, ids),
      await readSheets(tx, ids),
      await readCriteria(tx, vacancyIds),
      await readPanels(tx, vacancyIds),
      await readDocuments(tx, ids),
      await readWanted(tx, vacancyIds),
    ];
    return rows.map((row) => {
      const vacancy = vacancies.get(row.vacancy_id);
      const panel = panels.get(row.vacancy_id) ?? [];
      const own = sheets.get(row.id) ?? [];
      const step = shownStep(row, own);
      const sent = own.filter((sheet) => sheet.step === step && sheet.sentAt !== null);
      const owes = owesScores(
        {
          step,
          kind: row.kind,
          siftFinished: vacancy?.sift_finished_at !== null,
          panel,
          sheets: own,
        },
        context.membership.id,
      );
      const hidden = hiddenFrom(blind, row);
      return {
        id: row.id,
        vacancy: { id: row.vacancy_id, name: vacancy?.title ?? '' },
        number: row.number,
        name: names.get(row.id) ?? null,
        hidden,
        stage: { id: row.stage_id, name: row.stage_name, kind: row.kind },
        stageSince: iso(since.get(row.id) ?? row.applied_at),
        appliedAt: iso(row.applied_at),
        endedAt: isoOrNull(row.ended_at),
        clearedAt: isoOrNull(row.cleared_at),
        scored: sent.length,
        scoresNeeded:
          step === 'sift'
            ? (vacancy?.scorers_needed ?? 0)
            : panel.filter((member) => doesStep(member, 'interview')).length,
        average: owes ? null : panelAverage(sent, criteria.get(row.vacancy_id) ?? []),
        documentsMissing:
          row.cleared_at === null
            ? wantedState(wanted.get(row.vacancy_id) ?? [], documents.get(row.id) ?? []).filter(
                (file) => file.required && !file.sent,
              ).length
            : 0,
      };
    });
  }

  return { summaries };
}

export function candidateHandlers(deps: PeopleDependencies) {
  const { refuse, field, place, personOf } = helpers(deps);
  const { summaries } = candidateReads(deps);
  const { hold, jobsAppliedFor, notApplied, move, tell } = moving(deps);

  async function sheetsFor(
    tx: Tx,
    context: PeopleContext,
    row: CandidateRow,
  ): Promise<Pick<Candidate, 'sheets' | 'sheetsHeldBack'>> {
    const own = (await readSheets(tx, [row.id])).get(row.id) ?? [];
    const sent = own.filter((sheet) => sheet.sentAt !== null);
    if (sent.length === 0) return { sheets: [], sheetsHeldBack: 0 };
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    const panel = (await readPanels(tx, [row.vacancy_id])).get(row.vacancy_id) ?? [];
    const criteria = (await readCriteria(tx, [row.vacancy_id])).get(row.vacancy_id) ?? [];
    const names = await deps.memberNames(tx, unique(sent.map((sheet) => sheet.membershipId)));
    const shown = sent.filter(
      (sheet) =>
        !owesScores(
          {
            step: sheet.step,
            kind: row.kind,
            siftFinished: vacancy?.sift_finished_at !== null,
            panel,
            sheets: own,
          },
          context.membership.id,
        ),
    );
    return {
      sheets: shown.map((sheet): Sheet => ({
        id: sheet.id,
        step: sheet.step,
        scorer: names.get(sheet.membershipId) ?? null,
        sentAt: iso(sheet.sentAt ?? row.applied_at),
        scores: [...sheet.scores],
        average: weighted(sheet, usedAt(criteria, sheet.step)),
        comment: sheet.comment,
      })),
      sheetsHeldBack: sent.length - shown.length,
    };
  }

  async function toCandidate(
    tx: Tx,
    context: PeopleContext,
    candidateId: string,
  ): Promise<Candidate> {
    const db = peopleDb(tx);
    const row = await candidateRows(tx).where('c.id', '=', candidateId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const [summary] = await summaries(tx, context, [row]);
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    if (summary === undefined || vacancy === undefined) throw deps.notFound();
    const { hidden } = summary;
    const { timeZone, currency } = await tenantOf(tx);
    const names: ReadonlyMap<string, PersonLabel> =
      row.person_id === null || hidden ? new Map() : await deps.people(tx, [row.person_id]);
    const lists = await readLists(tx);
    const heard = lists.find((item) => item.id === row.heard_id);
    const response =
      row.response_id === null ? null : await deps.forms.response(tx, row.response_id);
    const documents = (await readDocuments(tx, [row.id])).get(row.id) ?? [];
    const wanted = (await readWanted(tx, [row.vacancy_id])).get(row.vacancy_id) ?? [];
    const others =
      row.person_id === null
        ? []
        : await candidateRows(tx)
            .where('c.vacancy_id', '=', row.vacancy_id)
            .where('c.person_id', '=', row.person_id)
            .where('c.id', '!=', row.id)
            .orderBy('c.number')
            .execute();
    const blind = await blindTo(tx, context);
    const criteria = (await readCriteria(tx, [row.vacancy_id])).get(row.vacancy_id) ?? [];

    const moves = await db
      .selectFrom('people.stage_move as m')
      .innerJoin('people.stage as t', 't.id', 'm.to_stage_id')
      .leftJoin('people.stage as f', 'f.id', 'm.from_stage_id')
      .leftJoin('people.list_item as r', 'r.id', 'm.reason_id')
      .select([
        'm.id',
        'm.created_at',
        'm.created_by',
        'f.name as from',
        't.name as to',
        'r.name as reason',
        'm.note',
      ])
      .where('m.candidate_id', '=', row.id)
      .orderBy('m.created_at', 'desc')
      .orderBy('m.id')
      .execute();
    const slots = await db
      .selectFrom('people.slot as t')
      .innerJoin('people.stage as g', 'g.id', 't.stage_id')
      .select(['t.id', 'g.name as stage', 't.starts_at', 't.ends_at', 't.place', 't.outcome'])
      .where('t.candidate_id', '=', row.id)
      .orderBy('t.starts_at')
      .execute();
    const offers = await db
      .selectFrom('people.offer')
      .select((eb) => [
        'id',
        'status',
        'salary_minor',
        'currency',
        'salary_per',
        eb.cast<string | null>('starts_on', 'text').as('starts_on'),
        eb.cast<string | null>('reply_by', 'text').as('reply_by'),
        'terms',
        'created_at',
        'created_by',
        'answered_at',
        'answer_note',
      ])
      .where('candidate_id', '=', row.id)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .execute();
    const checks = await db
      .selectFrom('people.offer_check as k')
      .innerJoin('people.list_item as i', 'i.id', 'k.item_id')
      .select((eb) => [
        'k.item_id',
        'i.name',
        'k.level',
        eb.cast<string | null>('k.seen_on', 'text').as('seen_on'),
        'k.seen_by',
        'k.updated_at',
      ])
      .where('k.candidate_id', '=', row.id)
      .orderBy('i.position')
      .orderBy('i.id')
      .execute();
    // The candidate's own name must not come back as the name of whoever applied.
    const themselves = row.source === 'portal' ? row.created_by : null;
    const members = await deps.memberNames(
      tx,
      unique(
        [
          ...moves.map((line) => line.created_by),
          ...offers.map((offer) => offer.created_by),
          ...checks.map((check) => check.seen_by),
        ].flatMap((id) => (id === null || id === themselves ? [] : [id])),
      ),
    );
    const by = (id: string | null) => (id === null ? null : (members.get(id) ?? null));
    const rules = await readRules(tx);
    return {
      ...summary,
      person: row.person_id === null || hidden ? null : personOf(names, row.person_id),
      appliedBefore: others.some((other) => other.number < row.number),
      // A link from one to the other would say who a candidate still hidden is.
      otherApplications: hidden
        ? []
        : others
            .filter((other) => !hiddenFrom(blind, other))
            .map(({ id, number }) => ({ id, number })),
      source: row.source as Candidate['source'],
      heard: heard === undefined ? null : { id: heard.id, name: heard.name },
      message: row.message,
      answers:
        response === null
          ? null
          : hidden
            ? shownAnswers(response, 'blind_reviewer', vacancy.hidden_fields)
            : shownAnswers(response, 'staff'),
      documents: hidden ? [] : [...documents],
      documentsWanted: wantedState(wanted, documents),
      updatedAt: iso(row.updated_at),
      note: hidden ? '' : row.note,
      criteria: criteria.map((criterion) => ({
        id: criterion.id,
        name: criterion.name,
        essential: criterion.essential,
        weight: criterion.weight,
        atSift: criterion.at_sift,
        atInterview: criterion.at_interview,
      })),
      scoreWords: vacancy.score_words,
      ...(await sheetsFor(tx, context, row)),
      slots: slots.map((slot) => ({
        id: slot.id,
        stage: slot.stage,
        startsAt: iso(slot.starts_at),
        endsAt: iso(slot.ends_at),
        place: slot.place,
        outcome: slot.outcome as 'came' | 'missed' | null,
      })),
      offers: offers.map((offer) => ({
        id: offer.id,
        status: offer.status as OfferStatus,
        salaryMinor: offer.salary_minor === null ? null : Number(offer.salary_minor),
        currency: offer.currency ?? currency,
        salaryPer: offer.salary_per as SalaryPeriod,
        startsOn: offer.starts_on,
        replyBy: offer.reply_by,
        terms: offer.terms,
        madeAt: iso(offer.created_at),
        madeBy: by(offer.created_by),
        answeredAt: isoOrNull(offer.answered_at),
        answerNote: offer.answer_note,
      })),
      checks: checks.map((check) => ({
        itemId: check.item_id,
        name: check.name,
        level: check.level,
        seenOn: check.seen_on,
        seenBy: by(check.seen_by),
        updatedAt: iso(check.updated_at),
      })),
      moves: moves.map((line) => ({
        id: line.id,
        at: iso(line.created_at),
        by: line.created_by === themselves ? null : by(line.created_by),
        from: line.from,
        to: line.to,
        reason: line.reason,
        note: line.note,
      })),
      clearsOn:
        row.ended_at === null || row.cleared_at !== null || rules === null
          ? null
          : clearingDay(
              todayIn(timeZone, row.ended_at),
              row.kind === 'hired' ? rules.keep_hired_months : rules.keep_months,
            ),
    };
  }

  async function listCandidates({
    tx,
    context,
    input,
  }: Args<{ body: CandidateQuery }>): Promise<CandidatePage> {
    const { words, vacancy, stage, standing, cursor } = input.body;
    const after = place(cursor);
    if (vacancy !== undefined) await notApplied(tx, context, [{ vacancy_id: vacancy }]);
    const applied = await jobsAppliedFor(tx, context);
    let query = peopleDb(tx)
      .selectFrom('people.candidate as c')
      .innerJoin('people.stage as s', 's.id', 'c.stage_id')
      .$if(applied.length > 0, (rows) => rows.where('c.vacancy_id', 'not in', [...applied]));
    if (words !== undefined && words !== '') {
      const found = await deps.peopleMatching(tx, words);
      if (found.length === 0) return { items: [], total: 0, nextCursor: null };
      query = query.where('c.person_id', 'in', [...found]);
      // Finding someone by name would say which numbered candidate they are.
      const blind = [...(await blindTo(tx, context))];
      if (blind.length > 0) {
        query = query.where((eb) =>
          eb.or([eb('c.vacancy_id', 'not in', blind), eb('s.kind', 'in', [...MET])]),
        );
      }
    }
    if (vacancy !== undefined) query = query.where('c.vacancy_id', '=', vacancy);
    if (stage !== undefined) query = query.where('c.stage_id', '=', stage);
    if (standing === 'open') query = query.where('c.ended_at', 'is', null);
    else if (standing === 'reference') {
      query = query.where((eb) =>
        eb.exists(
          eb
            .selectFrom('people.reference as r')
            .select('r.id')
            .whereRef('r.candidate_id', '=', 'c.id')
            .where('r.status', '=', 'given')
            .where('r.read_at', 'is', null),
        ),
      );
    } else if (standing !== undefined) query = query.where('s.kind', '=', standing);
    const { total } = await query
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    const page = await query
      .select(['c.id', 'c.applied_at'])
      .$if(after !== null, (rows) =>
        rows.where((eb) =>
          after === null ? eb.val(true) : beforeMoment(eb, 'c.applied_at', 'c.id', after),
        ),
      )
      .orderBy((eb) => toMillisecond(eb, 'c.applied_at'), 'desc')
      .orderBy('c.id')
      .limit(PAGE + 1)
      .execute();
    const shown = page.slice(0, PAGE);
    const last = shown.at(-1);
    return {
      items: await inOrder(
        tx,
        context,
        shown.map((row) => row.id),
      ),
      total: Number(total),
      nextCursor:
        page.length > PAGE && last !== undefined
          ? encodeCursor({ at: iso(last.applied_at), id: last.id })
          : null,
    };
  }

  /** Summaries of the candidates, in the order their ids are given. */
  async function inOrder(
    tx: Tx,
    context: PeopleContext,
    ids: readonly string[],
  ): Promise<CandidateSummary[]> {
    if (ids.length === 0) return [];
    const rows = await candidateRows(tx)
      .where('c.id', 'in', [...ids])
      .execute();
    const found = new Map(
      (await summaries(tx, context, rows)).map((candidate) => [candidate.id, candidate]),
    );
    return ids.flatMap((id) => found.get(id) ?? []);
  }

  async function getCandidate({ tx, context, input }: Args<CandidateParams>): Promise<Candidate> {
    const candidate = await toCandidate(tx, context, input.params.candidateId);
    await notApplied(tx, context, [{ vacancy_id: candidate.vacancy.id }]);
    // A cleared record is about nobody any more, so reading it is no read of a person.
    if (candidate.clearedAt === null) {
      await context.audit.read({ action: 'people.candidate.read', entityId: candidate.id });
    }
    return candidate;
  }

  /** The caller may read who a candidate is, or the refusal a blind panel or a rival gets. */
  async function requireNamed(tx: Tx, context: PeopleContext, candidateId: string): Promise<void> {
    const row = await candidateRows(tx).where('c.id', '=', candidateId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    await notApplied(tx, context, [row]);
    if (hiddenFrom(await blindTo(tx, context), row)) throw refuse('siftGoing');
  }

  async function downloadCandidateFile({
    tx,
    context,
    input,
  }: Args<{ params: { candidateId: string; fileId: string } }>) {
    const { candidateId, fileId } = input.params;
    await requireNamed(tx, context, candidateId);
    const documents = (await readDocuments(tx, [candidateId])).get(candidateId) ?? [];
    if (!documents.some((document) => document.id === fileId)) throw deps.notFound();
    return context.files.send(fileId, { audit: true });
  }

  /** The next number for a vacancy, which its held row keeps two requests from both taking. */
  async function nextNumber(tx: Tx, vacancyId: string): Promise<number> {
    const { last } = await peopleDb(tx)
      .selectFrom('people.candidate')
      .select((eb) => eb.fn.max('number').as('last'))
      .where('vacancy_id', '=', vacancyId)
      .executeTakeFirstOrThrow();
    return ((last as number | null) ?? 0) + 1;
  }

  /**
   * Sends back what someone scored before they applied for the job themselves,
   * so it no longer counts for or against the people they are up against.
   */
  async function returnTheirScores(
    tx: Tx,
    context: PeopleContext,
    { vacancyId, personId }: { readonly vacancyId: string; readonly personId: string },
  ): Promise<void> {
    const db = peopleDb(tx);
    const panel = await db
      .selectFrom('people.panel_member as p')
      .innerJoin('app.membership as m', 'm.id', 'p.membership_id')
      .select(['p.id', 'm.user_id'])
      .where('p.vacancy_id', '=', vacancyId)
      .execute();
    for (const member of panel) {
      if ((await deps.personFor(tx, member.user_id)) !== personId) continue;
      const sheets = await db
        .updateTable('people.sheet')
        .set({ submitted_at: null, updated_by: context.membership.id })
        .where('panel_member_id', '=', member.id)
        .where('submitted_at', 'is not', null)
        .where('candidate_id', 'in', (eb) =>
          eb
            .selectFrom('people.candidate')
            .select('id')
            .where('vacancy_id', '=', vacancyId)
            .where('ended_at', 'is', null),
        )
        .returning('id')
        .execute();
      for (const { id } of sheets) {
        await context.audit.record({ action: 'people.sheet.returned', entityId: id });
      }
    }
  }

  /** Adds someone to a held vacancy at its first stage, with the first line of their record. */
  async function add(
    tx: Tx,
    context: PeopleContext,
    values: {
      readonly vacancyId: string;
      readonly personId: string;
      readonly source: 'portal' | 'staff';
      readonly heardId: string | null;
      readonly responseId: string | null;
      readonly message: string;
      readonly taken: 'alreadyApplied' | 'alreadyIn';
    },
  ): Promise<string> {
    const db = peopleDb(tx);
    const by = context.membership.id;
    const first = firstStage(await readStages(tx), 'sift');
    if (first === undefined) throw refuse('notSetUp');
    if (
      values.heardId !== null &&
      !(await readLists(tx)).some(
        (item) => item.id === values.heardId && item.list === 'heard' && item.archived_at === null,
      )
    ) {
      throw field('heardId', 'itemGone');
    }
    const number = await nextNumber(tx, values.vacancyId);
    let id: string;
    try {
      ({ id } = await db
        .insertInto('people.candidate')
        .values((eb) => ({
          tenant_id: tenant(eb),
          vacancy_id: values.vacancyId,
          number,
          person_id: values.personId,
          source: values.source,
          heard_id: values.heardId,
          response_id: values.responseId,
          message: values.message,
          stage_id: first.id,
          created_by: by,
          updated_by: by,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (constraintOf(error) === 'candidate_one_open') throw refuse(values.taken);
      throw error;
    }
    await db
      .insertInto('people.stage_move')
      .values((eb) => ({
        tenant_id: tenant(eb),
        candidate_id: id,
        from_stage_id: null,
        to_stage_id: first.id,
        created_by: by,
      }))
      .execute();
    await returnTheirScores(tx, context, values);
    return id;
  }

  async function addCandidate({
    tx,
    context,
    input,
  }: Args<{ body: CandidateInput }>): Promise<Candidate> {
    const { vacancyId, personId, heardId, message } = input.body;
    const vacancy = await holdVacancy(tx, vacancyId);
    if (vacancy === undefined) throw field('vacancyId', 'vacancyChanged');
    if (vacancy.status === 'cancelled') throw refuse('vacancyCancelled');
    // A late application is a member's to accept, until the shortlisting is over.
    if (vacancy.opened_at === null) throw refuse('noSift');
    if (vacancy.sift_finished_at !== null) throw refuse('siftOver');
    const person = (await deps.people(tx, [personId])).get(personId);
    if (person?.current !== true) throw field('personId', 'noPerson');
    // They apply on the portal, as anyone does.
    if ((await deps.personFor(tx, context.session.userId)) === personId) throw refuse('ownRecord');
    await notApplied(tx, context, [{ vacancy_id: vacancyId }]);
    const id = await add(tx, context, {
      vacancyId,
      personId,
      source: 'staff',
      heardId,
      responseId: null,
      message,
      taken: 'alreadyIn',
    });
    await context.audit.record({ action: 'people.candidate.added', entityId: id });
    return toCandidate(tx, context, id);
  }

  async function updateCandidate({
    tx,
    context,
    input,
  }: Args<CandidateParams & { body: CandidateChange }>): Promise<Candidate> {
    const { candidateId } = input.params;
    const { heardId, note } = input.body;
    const row = await hold(tx, candidateId);
    await notApplied(tx, context, [row]);
    // The page they read shows no note, so what they send back would wipe it.
    if (hiddenFrom(await blindTo(tx, context), row)) throw refuse('siftGoing');
    if (
      heardId !== null &&
      heardId !== row.heard_id &&
      !(await readLists(tx)).some(
        (item) => item.id === heardId && item.list === 'heard' && item.archived_at === null,
      )
    ) {
      throw field('heardId', 'itemGone');
    }
    await peopleDb(tx)
      .updateTable('people.candidate')
      .set({ heard_id: heardId, note, updated_by: context.membership.id })
      .where('id', '=', candidateId)
      .execute();
    await context.audit.record({
      action: 'people.candidate.changed',
      entityId: candidateId,
      changes: {
        ...(heardId === row.heard_id
          ? {}
          : { 'people.candidate.heard_id': { before: row.heard_id, after: heardId } }),
        ...(note === row.note ? {} : { 'people.candidate.note': {} }),
      },
    });
    return toCandidate(tx, context, candidateId);
  }

  async function moveCandidates({
    tx,
    context,
    input,
  }: Args<{ body: MoveCandidates }>): Promise<{ moved: number }> {
    const { candidateIds, stageId, reasonId, note, tell: telling, goAhead } = input.body;
    const rows = await holdCandidates(tx, candidateIds);
    if (rows.length !== candidateIds.length) throw deps.notFound();
    if (rows.some((row) => row.cleared_at !== null)) throw refuse('cleared');
    await notApplied(tx, context, rows);
    const to = (await readStages(tx)).find((stage) => stage.id === stageId);
    if (to === undefined || to.archived_at !== null) throw field('stageId', 'stageGone');
    if (rows.some((row) => row.stage_id === stageId)) throw field('stageId', 'sameStage');
    if (to.kind === 'unsuccessful' && reasonId === null) throw field('reasonId', 'reasonNeeded');
    if (
      reasonId !== null &&
      !(await readLists(tx)).some(
        (item) => item.id === reasonId && item.list === 'reason' && item.archived_at === null,
      )
    ) {
      throw field('reasonId', 'itemGone');
    }
    // Someone who withdrew chose to, whoever has scored them.
    if (to.kind !== 'withdrawn' && to.kind !== 'sift' && !goAhead) {
      const sifting = rows.filter((row) => row.kind === 'sift');
      if ((await tooFewScores(tx, sifting)).length > 0) throw field('goAhead', 'notScored');
    }
    for (const row of rows) {
      await move(tx, context, row, { to, reasonId, note });
      await context.audit.record({
        action: 'people.candidate.moved',
        entityId: row.id,
        changes: { 'people.candidate.stage_id': { before: row.stage_id, after: to.id } },
      });
      if (telling) await tell(tx, context, row, 'moved');
    }
    return { moved: rows.length };
  }

  async function readPersonRecruitment({
    tx,
    context,
    input,
  }: Args<{ body: { person: string } }>): Promise<PersonRecruitment> {
    const blind = await blindTo(tx, context);
    const applied = await jobsAppliedFor(tx, context);
    const rows = await candidateRows(tx)
      .where('c.person_id', '=', input.body.person)
      .orderBy('c.applied_at', 'desc')
      .orderBy('c.id')
      .execute();
    return {
      candidates: await summaries(
        tx,
        context,
        rows.filter((row) => !hiddenFrom(blind, row) && !applied.includes(row.vacancy_id)),
      ),
      heldBack: blind.size > 0 || applied.length > 0,
    };
  }

  return {
    add,
    inOrder,
    requireNamed,
    toCandidate,
    handlers: {
      listCandidates,
      getCandidate,
      downloadCandidateFile,
      addCandidate,
      updateCandidate,
      moveCandidates,
      readPersonRecruitment,
    },
  };
}
