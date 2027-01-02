// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A candidate's own side: applying, where they stand, the files they were
// asked for, an interview time and an offer. They read the words a stage
// has for them and nothing about how they were chosen: no score, no note,
// no reason and no other candidate.

import { funderToday } from '@pixel-scientists/db';
import { fileRefusalMessages, fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { todayIn } from '@pixel-scientists/domain/platform';

import type {
  AnswerOffer,
  CandidateDocument,
  JobApplyInput,
  JobApplyState,
  MyApplication,
  MyApplications,
  MyApplicationSummary,
  NameReferee,
  SalaryPeriod,
} from '../contracts/index.ts';
import { MAX_FILES } from '../contracts/index.ts';
import { candidateHandlers, readDocuments, readWanted, wantedState } from './candidates.ts';
import { clearingDay } from './clearing.ts';
import {
  helpers,
  iso,
  isoOrNull,
  peopleDb,
  tenant,
  tenantOf,
  unique,
  type Args,
  type PeopleDependencies,
  type Tx,
} from './context.ts';
import { interviewHandlers } from './interviews.ts';
import { candidateRows, moving, type CandidateRow } from './moves.ts';
import { answerOffer, openOffer } from './offers.ts';
import { ownCandidate } from './own.ts';
import { canAsk, namedReferees } from './references.ts';
import { firstStage, inUse, readLists, readRules, readStages } from './settings.ts';
import { holdVacancy, readVacancies, takesApplications, type VacancyRow } from './vacancies.ts';

export interface OnApplication<P = object> {
  readonly params: { readonly candidateId: string } & P;
}

/** The most free times a candidate chooses from. */
const MAX_TIMES = 100;

export function portalHandlers(deps: PeopleDependencies) {
  const { refuse, field, now } = helpers(deps);
  const { add } = candidateHandlers(deps);
  const { hold, move, tell } = moving(deps);
  const { take } = interviewHandlers(deps);
  const own = ownCandidate(deps);

  /** An advertised job. Any other reads as a missing one. */
  function openJob(vacancy: VacancyRow | undefined): VacancyRow {
    if (vacancy === undefined || !takesApplications(vacancy, now())) throw deps.notFound();
    return vacancy;
  }

  /** The caller's latest answers to a job's form that no application has used. */
  async function freshAnswers(tx: Tx, formId: string, personId: string): Promise<string | null> {
    const responseId = await deps.forms.latestResponse(tx, formId, personId);
    if (responseId === null) return null;
    const used = await peopleDb(tx)
      .selectFrom('people.candidate')
      .select('id')
      .where('response_id', '=', responseId)
      .executeTakeFirst();
    return used === undefined ? responseId : null;
  }

  async function getJobApplyState({
    tx,
    context,
    input,
  }: Args<{ params: { vacancyId: string } }>): Promise<JobApplyState> {
    const { vacancyId } = input.params;
    const vacancy = openJob((await readVacancies(tx, [vacancyId])).get(vacancyId));
    const personId = await deps.personFor(tx, context.session.userId);
    const applied =
      personId === null
        ? undefined
        : await peopleDb(tx)
            .selectFrom('people.candidate')
            .select('id')
            .where('vacancy_id', '=', vacancyId)
            .where('person_id', '=', personId)
            .where('ended_at', 'is', null)
            .executeTakeFirst();
    const formId = vacancy.form_id;
    const wanted = (await readWanted(tx, [vacancyId])).get(vacancyId) ?? [];
    return {
      id: vacancy.id,
      title: vacancy.title,
      formId,
      answered:
        formId !== null && personId !== null && (await freshAnswers(tx, formId, personId)) !== null,
      applicationId: applied?.id ?? null,
      heard: inUse(await readLists(tx), 'heard'),
      blind: vacancy.blind,
      documents: wanted.map(({ name, required }) => ({ name, required })),
      refereesWanted: vacancy.referees_wanted,
    };
  }

  async function applyForJob({
    tx,
    context,
    input,
  }: Args<{ params: { vacancyId: string }; body: JobApplyInput }>): Promise<MyApplication> {
    const { vacancyId } = input.params;
    const { message, heardId } = input.body;
    const vacancy = openJob(await holdVacancy(tx, vacancyId));
    const { userId, email } = context.session;
    const person = await deps.ensurePerson(tx, { userId, email: await email() });
    if (person.created) {
      await context.audit.record({ action: 'party.person.created', entityId: person.personId });
    }
    const formId = vacancy.form_id;
    const responseId = formId === null ? null : await freshAnswers(tx, formId, person.personId);
    if (formId !== null && responseId === null) {
      throw refuse((await deps.forms.takes(tx, formId)) ? 'answerFirst' : 'formNotOpen');
    }
    if (formId === null && message === '') throw field('message', 'sayMore');
    const id = await add(tx, context, {
      vacancyId,
      personId: person.personId,
      source: 'portal',
      heardId,
      responseId,
      message,
      taken: 'alreadyApplied',
    });
    await context.audit.record({ action: 'people.candidate.applied', entityId: id });
    await tell(tx, context, { id, source: 'portal' }, 'received');
    return toMine(tx, await own(tx, context, id));
  }

  /** What each application has waiting for the person, and the row's own words for where it stands. */
  async function toSummaries(
    tx: Tx,
    rows: readonly CandidateRow[],
  ): Promise<MyApplicationSummary[]> {
    if (rows.length === 0) return [];
    const db = peopleDb(tx);
    const ids = rows.map((row) => row.id);
    const vacancyIds = unique(rows.map((row) => row.vacancy_id));
    const [vacancies, stages, wanted, documents] = [
      await readVacancies(tx, vacancyIds),
      new Map((await readStages(tx)).map((stage) => [stage.id, stage])),
      await readWanted(tx, vacancyIds),
      await readDocuments(tx, ids),
    ];
    const named = await namedReferees(tx, ids);
    const today = await funderToday(tx, now());
    const offers = await db
      .selectFrom('people.offer')
      .select((eb) => ['candidate_id', eb.cast<string | null>('reply_by', 'text').as('reply_by')])
      .where('candidate_id', 'in', ids)
      .where('status', '=', 'made')
      .execute();
    const booked = await db
      .selectFrom('people.slot')
      .select(['candidate_id', 'stage_id'])
      .where('candidate_id', 'in', ids)
      .execute();
    const free = await db
      .selectFrom('people.slot')
      .select(['vacancy_id', 'stage_id'])
      .distinct()
      .where('vacancy_id', 'in', vacancyIds)
      .where('candidate_id', 'is', null)
      .where('starts_at', '>', now())
      .execute();
    return rows.map((row) => {
      const vacancy = vacancies.get(row.vacancy_id);
      const stage = stages.get(row.stage_id);
      const missing = wantedState(
        wanted.get(row.vacancy_id) ?? [],
        documents.get(row.id) ?? [],
      ).some((file) => file.required && !file.sent);
      const toDo: MyApplicationSummary['toDo'] = [];
      if (missing && filesOpen(row, vacancy)) toDo.push('documents');
      if (
        row.ended_at === null &&
        (named.get(row.id) ?? []).length < (vacancy?.referees_wanted ?? 0)
      ) {
        toDo.push('referees');
      }
      if (
        row.kind === 'interview' &&
        !booked.some((slot) => slot.candidate_id === row.id && slot.stage_id === row.stage_id) &&
        free.some((slot) => slot.vacancy_id === row.vacancy_id && slot.stage_id === row.stage_id)
      ) {
        toDo.push('interview');
      }
      if (
        offers.some(
          (offer) =>
            offer.candidate_id === row.id && (offer.reply_by === null || offer.reply_by >= today),
        )
      ) {
        toDo.push('offer');
      }
      return {
        id: row.id,
        job: vacancy?.title ?? '',
        kind: row.kind,
        standing:
          stage === undefined || stage.portal_words === '' ? row.stage_name : stage.portal_words,
        appliedAt: iso(row.applied_at),
        ended: row.ended_at !== null,
        toDo,
      };
    });
  }

  /** Files may change while the application is being shortlisted, so the panel never scores a moving target. */
  const filesOpen = (
    row: Pick<CandidateRow, 'kind'>,
    vacancy: Pick<VacancyRow, 'sift_finished_at' | 'status'> | undefined,
  ): boolean =>
    row.kind === 'sift' && vacancy?.sift_finished_at === null && vacancy.status !== 'cancelled';

  async function toMine(tx: Tx, row: CandidateRow): Promise<MyApplication> {
    const db = peopleDb(tx);
    const [summary] = await toSummaries(tx, [row]);
    if (summary === undefined) throw deps.notFound();
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    const { timeZone, currency } = await tenantOf(tx);
    const rules = await readRules(tx);
    const documents = (await readDocuments(tx, [row.id])).get(row.id) ?? [];
    const wanted = (await readWanted(tx, [row.vacancy_id])).get(row.vacancy_id) ?? [];
    const times = await db
      .selectFrom('people.slot')
      .select(['id', 'starts_at', 'ends_at', 'place', 'candidate_id'])
      .where('vacancy_id', '=', row.vacancy_id)
      .where('stage_id', '=', row.stage_id)
      .where((eb) =>
        eb.or([
          eb('candidate_id', '=', row.id),
          ...(row.kind === 'interview'
            ? [eb.and([eb('candidate_id', 'is', null), eb('starts_at', '>', now())])]
            : []),
        ]),
      )
      .orderBy('starts_at')
      .orderBy('id')
      .limit(MAX_TIMES)
      .execute();
    const slot = (time: (typeof times)[number]) => ({
      id: time.id,
      startsAt: iso(time.starts_at),
      endsAt: iso(time.ends_at),
      place: time.place,
    });
    const interview = times.find((time) => time.candidate_id === row.id);
    const offer = await db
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
        'answered_at',
      ])
      .where('candidate_id', '=', row.id)
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    const moves = await db
      .selectFrom('people.stage_move as m')
      .innerJoin('people.stage as t', 't.id', 'm.to_stage_id')
      .select(['m.created_at', 'm.from_stage_id', 'm.to_stage_id', 't.name', 't.portal_words'])
      .where('m.candidate_id', '=', row.id)
      .orderBy('m.created_at')
      .orderBy('m.id')
      .execute();
    return {
      ...summary,
      timeZone,
      message: row.message,
      documents: [...documents],
      documentsWanted: wantedState(wanted, documents),
      documentsOpen: filesOpen(row, vacancy),
      refereesWanted: vacancy?.referees_wanted ?? 0,
      referees: [...((await namedReferees(tx, [row.id])).get(row.id) ?? [])],
      interview: interview === undefined ? null : slot(interview),
      slots: times.filter((time) => time.candidate_id === null).map(slot),
      offer:
        offer === undefined
          ? null
          : {
              id: offer.id,
              status: offer.status as 'made' | 'accepted' | 'declined' | 'withdrawn',
              salaryMinor: offer.salary_minor === null ? null : Number(offer.salary_minor),
              currency: offer.currency ?? currency,
              salaryPer: offer.salary_per as SalaryPeriod,
              startsOn: offer.starts_on,
              replyBy: offer.reply_by,
              terms: offer.terms,
              madeAt: iso(offer.created_at),
              answeredAt: isoOrNull(offer.answered_at),
            },
      steps: moves
        .filter((line) => line.from_stage_id !== line.to_stage_id)
        .map((line) => ({
          at: iso(line.created_at),
          words: line.portal_words === '' ? line.name : line.portal_words,
        })),
      canWithdraw: row.ended_at === null,
      asksMonitoring: (rules?.monitoring_questions ?? []).length > 0,
      deletedOn:
        row.ended_at === null || rules === null
          ? null
          : clearingDay(
              todayIn(timeZone, row.ended_at),
              row.kind === 'hired' ? rules.keep_hired_months : rules.keep_months,
            ),
    };
  }

  async function listMyApplications({ tx, context }: Args<unknown>): Promise<MyApplications> {
    const personId = await deps.personFor(tx, context.session.userId);
    if (personId === null) return { applications: [] };
    const rows = await candidateRows(tx)
      .where('c.person_id', '=', personId)
      .orderBy('c.applied_at', 'desc')
      .orderBy('c.id')
      .limit(200)
      .execute();
    return { applications: await toSummaries(tx, rows) };
  }

  async function getMyApplication({
    tx,
    context,
    input,
  }: Args<OnApplication>): Promise<MyApplication> {
    return toMine(tx, await own(tx, context, input.params.candidateId));
  }

  async function withdrawMyApplication({
    tx,
    context,
    input,
  }: Args<OnApplication>): Promise<MyApplication> {
    const { candidateId } = input.params;
    await own(tx, context, candidateId);
    const row = await hold(tx, candidateId);
    if (row.ended_at !== null) throw refuse('ended');
    const to = firstStage(await readStages(tx), 'withdrawn');
    if (to === undefined) throw deps.notFound();
    await move(tx, context, row, { to });
    await context.audit.record({
      action: 'people.candidate.withdrawn',
      entityId: row.id,
      changes: { 'people.candidate.stage_id': { before: row.stage_id, after: to.id } },
    });
    return toMine(tx, await own(tx, context, candidateId));
  }

  /** Naming someone emails nobody: a member asks for each reference (ADR 0095). */
  async function nameMyReferee({
    tx,
    context,
    input,
  }: Args<OnApplication & { body: NameReferee }>): Promise<MyApplication> {
    const { candidateId } = input.params;
    const { name, email, capacity, askFirst } = input.body;
    await own(tx, context, candidateId);
    const row = await hold(tx, candidateId);
    if (!canAsk(row)) throw refuse('ended');
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    const named = (await namedReferees(tx, [candidateId])).get(candidateId) ?? [];
    if (named.length >= (vacancy?.referees_wanted ?? 0)) throw refuse('refereesEnough');
    const same = (other: string): boolean => other.toLowerCase() === email.toLowerCase();
    if (same(await context.session.email())) throw field('email', 'refereeSelf');
    if (named.some((referee) => same(referee.email))) throw field('email', 'refereeNamed');
    const { id } = await peopleDb(tx)
      .insertInto('people.named_referee')
      .values((eb) => ({
        tenant_id: tenant(eb),
        candidate_id: candidateId,
        name,
        email,
        capacity,
        ask_first: askFirst,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'people.named_referee.added', entityId: id });
    return toMine(tx, await own(tx, context, candidateId));
  }

  async function removeMyReferee({
    tx,
    context,
    input,
  }: Args<OnApplication<{ refereeId: string }>>): Promise<MyApplication> {
    const { candidateId, refereeId } = input.params;
    await own(tx, context, candidateId);
    // Held as asking for a reference holds it, so nobody is written to as they are taken out.
    await hold(tx, candidateId);
    const named = (await namedReferees(tx, [candidateId])).get(candidateId) ?? [];
    const referee = named.find(({ id }) => id === refereeId);
    if (referee === undefined) throw deps.notFound();
    if (referee.asked) throw refuse('refereeAsked');
    // Recorded first, so the event finds whose it was.
    await context.audit.record({
      action: 'people.named_referee.removed',
      entityId: refereeId,
      changes: { 'people.named_referee.candidate_id': { before: candidateId } },
    });
    await peopleDb(tx).deleteFrom('people.named_referee').where('id', '=', refereeId).execute();
    return toMine(tx, await own(tx, context, candidateId));
  }

  /** Refuses a file for an application whose files are fixed, that did not ask for it, or that has enough. */
  async function checkRoom(tx: Tx, row: CandidateRow, itemId: string): Promise<void> {
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    if (!filesOpen(row, vacancy)) throw refuse('documentsClosed');
    const wanted = (await readWanted(tx, [row.vacancy_id])).get(row.vacancy_id) ?? [];
    if (!wanted.some((file) => file.id === itemId)) throw refuse('documentKind');
    const { n } = await peopleDb(tx)
      .selectFrom('people.document')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('candidate_id', '=', row.id)
      .executeTakeFirstOrThrow();
    if (Number(n) >= MAX_FILES) throw refuse('documentsFull');
  }

  async function addMyDocument({
    tx,
    context,
    input,
  }: Args<
    OnApplication<{ itemId: string }> & { body: { name: string; bytes: Uint8Array } }
  >): Promise<CandidateDocument> {
    const { candidateId, itemId } = input.params;
    const { name, bytes } = input.body;
    await checkRoom(tx, await own(tx, context, candidateId), itemId);
    const result = await context.files.store({
      name,
      bytes,
      allowedTypes: fileTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    if ('refusal' in result) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[result.refusal];
      context.afterCommit(() =>
        Promise.reject(deps.refuse(400, message, [{ field: 'body', message }])),
      );
      return undefined as never;
    }
    // Scanning takes a while, so the application is held and checked again.
    await checkRoom(tx, await hold(tx, candidateId), itemId);
    const { id } = await peopleDb(tx)
      .insertInto('people.document')
      .values((eb) => ({
        tenant_id: tenant(eb),
        candidate_id: candidateId,
        item_id: itemId,
        file_id: result.file.id,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'people.document.added', entityId: id });
    const document = ((await readDocuments(tx, [candidateId])).get(candidateId) ?? []).find(
      (one) => one.id === result.file.id,
    );
    if (document === undefined) throw deps.notFound();
    return document;
  }

  async function getMyDocument({ tx, context, input }: Args<OnApplication<{ fileId: string }>>) {
    const { candidateId, fileId } = input.params;
    await own(tx, context, candidateId);
    const documents = (await readDocuments(tx, [candidateId])).get(candidateId) ?? [];
    if (!documents.some((document) => document.id === fileId)) throw deps.notFound();
    return context.files.send(fileId, { audit: false });
  }

  async function removeMyDocument({
    tx,
    context,
    input,
  }: Args<OnApplication<{ fileId: string }>>): Promise<undefined> {
    const { candidateId, fileId } = input.params;
    await own(tx, context, candidateId);
    const row = await hold(tx, candidateId);
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    if (!filesOpen(row, vacancy)) throw refuse('documentsClosed');
    const db = peopleDb(tx);
    const document = await db
      .selectFrom('people.document')
      .select('id')
      .where('candidate_id', '=', candidateId)
      .where('file_id', '=', fileId)
      .executeTakeFirst();
    if (document === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'people.document.removed',
      entityId: document.id,
      changes: { 'people.document.candidate_id': { before: candidateId } },
    });
    await db.deleteFrom('people.document').where('id', '=', document.id).execute();
    return undefined;
  }

  async function chooseMyInterview({
    tx,
    context,
    input,
  }: Args<OnApplication<{ slotId: string }>>): Promise<MyApplication> {
    const { candidateId, slotId } = input.params;
    await own(tx, context, candidateId);
    await take(tx, context, await hold(tx, candidateId), slotId);
    return toMine(tx, await own(tx, context, candidateId));
  }

  async function answerMyOffer({
    tx,
    context,
    input,
  }: Args<OnApplication & { body: AnswerOffer }>): Promise<MyApplication> {
    const { candidateId } = input.params;
    const { answer, note } = input.body;
    await own(tx, context, candidateId);
    await hold(tx, candidateId);
    const offer = await openOffer(tx, candidateId);
    if (offer?.status !== 'made') throw refuse('offerDone');
    if (offer.reply_by !== null && offer.reply_by < (await funderToday(tx, now()))) {
      throw refuse('offerLate');
    }
    await answerOffer(tx, context, offer.id, {
      status: answer === 'accept' ? 'accepted' : 'declined',
      note,
      at: now(),
    });
    return toMine(tx, await own(tx, context, candidateId));
  }

  return {
    getJobApplyState,
    applyForJob,
    listMyApplications,
    getMyApplication,
    withdrawMyApplication,
    addMyDocument,
    getMyDocument,
    removeMyDocument,
    nameMyReferee,
    removeMyReferee,
    chooseMyInterview,
    answerMyOffer,
  };
}
