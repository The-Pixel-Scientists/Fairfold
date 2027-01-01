// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Scoring, one member at a time. Someone on a vacancy's panel reads a
// candidate as the panel may see them, scores each criterion and sends the
// scores, which fixes them. Until then they see nobody else's. The board
// puts every candidate's scores side by side in the order they applied:
// Fairfold ranks nobody, and a member moves each one.

import type {
  Candidate,
  MyScoring,
  MyScoringList,
  ScoreBoard,
  ScoringPage,
  SheetInput,
  Step,
} from '../contracts/index.ts';
import { blindTo, hiddenFrom, namesShown, shownAnswers } from './blind.ts';
import { candidateHandlers, readDocuments } from './candidates.ts';
import {
  constraintOf,
  helpers,
  iso,
  isoOrNull,
  peopleDb,
  tenant,
  unique,
  type Args,
  type PeopleContext,
  type PeopleDependencies,
  type Tx,
} from './context.ts';
import { NEVER } from './last-changes.ts';
import { candidateRows, moving, type CandidateRow } from './moves.ts';
import {
  doesStep,
  mean,
  owesScores,
  panelAverage,
  readCriteria,
  readPanels,
  readSheets,
  usedAt,
  weighted,
  type PanelRow,
} from './scores.ts';
import { readVacancies, type VacancyRow } from './vacancies.ts';

export interface ScoringParams {
  readonly params: { readonly candidateId: string };
  readonly query: { readonly step: Step };
}

/** Whether a candidate can be scored at a step now. */
const scorable = (
  vacancy: Pick<VacancyRow, 'status' | 'sift_finished_at'>,
  candidate: Pick<CandidateRow, 'kind' | 'cleared_at'>,
  step: Step,
): boolean =>
  vacancy.status !== 'cancelled' &&
  candidate.cleared_at === null &&
  (step === 'sift'
    ? candidate.kind === 'sift' && vacancy.sift_finished_at === null
    : candidate.kind === 'interview');

/** Whether a candidate on the caller's list still waits for their scores. */
export const isToScore = ({ standing }: MyScoring['candidates'][number]): boolean =>
  standing === 'to_do' || standing === 'started';

export function scoringHandlers(deps: PeopleDependencies) {
  const { refuse, field } = helpers(deps);
  const { hold, jobsAppliedFor, notApplied } = moving(deps);
  const { toCandidate } = candidateHandlers(deps);

  async function listMyScoring({ tx, context }: Args<unknown>): Promise<MyScoringList> {
    const db = peopleDb(tx);
    const mine = await db
      .selectFrom('people.panel_member as p')
      .innerJoin('people.vacancy as v', 'v.id', 'p.vacancy_id')
      .select(['p.vacancy_id', 'p.sifts', 'p.interviews'])
      .where('p.membership_id', '=', context.membership.id)
      .where('v.status', 'in', ['open', 'closed'])
      .execute();
    const applied = await jobsAppliedFor(tx, context);
    const vacancyIds = mine.flatMap((row) =>
      applied.includes(row.vacancy_id) ? [] : [row.vacancy_id],
    );
    if (vacancyIds.length === 0) return { scoring: [] };
    const vacancies = await readVacancies(tx, vacancyIds);
    const candidates = await candidateRows(tx)
      .where('c.vacancy_id', 'in', vacancyIds)
      .where('s.kind', 'in', ['sift', 'interview'])
      .where('c.cleared_at', 'is', null)
      .orderBy('c.number')
      .execute();
    const sheets = await readSheets(
      tx,
      candidates.map((row) => row.id),
    );
    const blind = await blindTo(tx, context);
    const known = await namesShown(deps, tx, blind, candidates);
    const slots = new Map(
      candidates.length === 0
        ? []
        : (
            await db
              .selectFrom('people.slot')
              .select(['candidate_id', 'stage_id', 'starts_at'])
              .where(
                'candidate_id',
                'in',
                candidates.map((row) => row.id),
              )
              .execute()
          ).map((slot) => [`${String(slot.candidate_id)}:${slot.stage_id}`, slot.starts_at]),
    );
    const scoring = mine.flatMap((member) => {
      const vacancy = vacancies.get(member.vacancy_id);
      if (vacancy === undefined) return [];
      return (['sift', 'interview'] as const).flatMap((step): MyScoring[] => {
        if (!(step === 'sift' ? member.sifts : member.interviews)) return [];
        const rows = candidates.filter(
          (row) => row.vacancy_id === vacancy.id && scorable(vacancy, row, step),
        );
        if (rows.length === 0) return [];
        return [
          {
            vacancy: { id: vacancy.id, name: vacancy.title },
            step,
            closesAt: isoOrNull(vacancy.closes_at),
            blind: step === 'sift' && vacancy.blind,
            open: true,
            candidates: rows.map((row) => {
              const all = (sheets.get(row.id) ?? []).filter((sheet) => sheet.step === step);
              const own = all.find((sheet) => sheet.membershipId === context.membership.id);
              const enough =
                step === 'sift' &&
                all.filter((sheet) => sheet.sentAt !== null).length >= vacancy.scorers_needed;
              return {
                id: row.id,
                number: row.number,
                name: known.get(row.id) ?? null,
                standing:
                  own === undefined
                    ? enough
                      ? 'enough'
                      : 'to_do'
                    : own.sentAt === null
                      ? 'started'
                      : 'sent',
                startsAt:
                  step === 'interview'
                    ? isoOrNull(slots.get(`${row.id}:${row.stage_id}`) ?? null)
                    : null,
              };
            }),
          },
        ];
      });
    });
    return {
      scoring: scoring.sort(
        (a, b) =>
          (a.closesAt ?? '9999').localeCompare(b.closesAt ?? '9999') ||
          a.vacancy.name.localeCompare(b.vacancy.name) ||
          b.step.localeCompare(a.step),
      ),
    };
  }

  /** The caller's place on the panel for a candidate and step. Anyone else gets the answer a missing one does. */
  async function seat(
    tx: Tx,
    context: PeopleContext,
    candidateId: string,
    step: Step,
  ): Promise<{ row: CandidateRow; vacancy: VacancyRow; member: PanelRow }> {
    const row = await candidateRows(tx).where('c.id', '=', candidateId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    const member = ((await readPanels(tx, [row.vacancy_id])).get(row.vacancy_id) ?? []).find(
      (one) => one.membership_id === context.membership.id,
    );
    if (vacancy === undefined || member === undefined || !doesStep(member, step)) {
      throw deps.notFound();
    }
    await notApplied(tx, context, [row]);
    // A candidate not at the step yet is not the panel's to read.
    const own = (await readSheets(tx, [row.id])).get(row.id) ?? [];
    if (
      !scorable(vacancy, row, step) &&
      !own.some((sheet) => sheet.step === step && sheet.membershipId === member.membership_id)
    ) {
      throw deps.notFound();
    }
    return { row, vacancy, member };
  }

  async function toPage(tx: Tx, context: PeopleContext, candidateId: string, step: Step) {
    const { row, vacancy } = await seat(tx, context, candidateId, step);
    const { id: me } = context.membership;
    const blind = await blindTo(tx, context);
    const hidden = hiddenFrom(blind, row);
    const known = await namesShown(deps, tx, blind, [row]);
    const response =
      row.response_id === null ? null : await deps.forms.response(tx, row.response_id);
    const criteria = usedAt(
      (await readCriteria(tx, [row.vacancy_id])).get(row.vacancy_id) ?? [],
      step,
    );
    const all = (await readSheets(tx, [row.id])).get(row.id) ?? [];
    const sheets = all.filter((sheet) => sheet.step === step);
    const mine = sheets.find((sheet) => sheet.membershipId === me);
    const others = sheets.filter((sheet) => sheet.membershipId !== me && sheet.sentAt !== null);
    const scorers =
      mine?.sentAt === undefined || mine.sentAt === null
        ? new Map<string, string | null>()
        : await deps.memberNames(tx, unique(others.map((sheet) => sheet.membershipId)));
    const questions =
      step === 'sift'
        ? []
        : await peopleDb(tx)
            .selectFrom('people.question')
            .select(['id', 'words', 'listen_for', 'criterion_id'])
            .where('vacancy_id', '=', row.vacancy_id)
            .orderBy('position')
            .orderBy('id')
            .execute();
    const list = (await listMyScoring({ tx, context, input: undefined })).scoring.find(
      (one) => one.vacancy.id === row.vacancy_id && one.step === step,
    );
    const left = list?.candidates.filter((one) => isToScore(one) && one.id !== row.id);
    const page: ScoringPage = {
      id: row.id,
      number: row.number,
      name: known.get(row.id) ?? null,
      vacancy: { id: vacancy.id, name: vacancy.title },
      step,
      stage: { id: row.stage_id, name: row.stage_name, kind: row.kind },
      blind: hidden,
      open: scorable(vacancy, row, step),
      message: row.message,
      answers:
        response === null
          ? null
          : shownAnswers(
              response,
              hidden ? 'blind_reviewer' : 'reviewer',
              step === 'sift' && vacancy.sift_finished_at === null ? vacancy.hidden_fields : [],
            ),
      documents: hidden ? [] : [...((await readDocuments(tx, [row.id])).get(row.id) ?? [])],
      scoreWords: vacancy.score_words,
      criteria: criteria.map(({ id, name, guidance, essential, weight }) => ({
        id,
        name,
        guidance,
        essential,
        weight,
      })),
      questions: questions.map((question) => ({
        id: question.id,
        words: question.words,
        listenFor: question.listen_for,
        criterionId: question.criterion_id,
      })),
      mine: {
        sentAt: isoOrNull(mine?.sentAt ?? null),
        scores: mine === undefined ? [] : [...mine.scores],
        comment: mine?.comment ?? '',
      },
      others:
        mine?.sentAt === undefined || mine.sentAt === null
          ? []
          : others.map((sheet) => ({
              id: sheet.id,
              step: sheet.step,
              scorer: scorers.get(sheet.membershipId) ?? null,
              sentAt: iso(sheet.sentAt ?? row.applied_at),
              scores: [...sheet.scores],
              average: weighted(sheet, criteria),
              comment: sheet.comment,
            })),
      nextId: (left?.find((one) => one.number > row.number) ?? left?.[0])?.id ?? null,
      updatedAt: iso(mine?.changedAt ?? NEVER),
    };
    return page;
  }

  async function getScoring({ tx, context, input }: Args<ScoringParams>): Promise<ScoringPage> {
    const page = await toPage(tx, context, input.params.candidateId, input.query.step);
    await context.audit.read({ action: 'people.candidate.read', entityId: page.id });
    return page;
  }

  async function saveScoring({
    tx,
    context,
    input,
  }: Args<ScoringParams & { body: SheetInput }>): Promise<ScoringPage> {
    const { candidateId } = input.params;
    const { step } = input.query;
    const { body } = input;
    const db = peopleDb(tx);
    const { member } = await seat(tx, context, candidateId, step);
    // Held, so the candidate cannot be moved on while the scores are sent.
    const row = await hold(tx, candidateId);
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    if (vacancy === undefined) throw deps.notFound();
    if (step === 'sift' && vacancy.sift_finished_at !== null) throw refuse('siftOver');
    if (!scorable(vacancy, row, step)) throw refuse('notAtStep');
    const criteria = usedAt(
      (await readCriteria(tx, [row.vacancy_id])).get(row.vacancy_id) ?? [],
      step,
    );
    const wanted = new Set(criteria.map((criterion) => criterion.id));
    const given = body.scores.flatMap(({ criterionId, score, note }) =>
      score === null ? [] : [{ criterionId, score, note }],
    );
    if (body.scores.some(({ criterionId }) => !wanted.has(criterionId))) {
      throw field('scores', 'itemGone');
    }
    if (given.some(({ score }) => score >= vacancy.score_words.length)) {
      throw field('scores', 'scoreRange');
    }
    const by = context.membership.id;
    const sheet = await db
      .insertInto('people.sheet')
      .values((eb) => ({
        tenant_id: tenant(eb),
        candidate_id: candidateId,
        panel_member_id: member.id,
        step,
        created_by: by,
        updated_by: by,
      }))
      .onConflict((oc) =>
        oc
          .columns(['tenant_id', 'candidate_id', 'panel_member_id', 'step'])
          .doUpdateSet({ updated_by: by }),
      )
      .returning(['id', 'submitted_at'])
      .executeTakeFirstOrThrow();
    if (sheet.submitted_at !== null) throw refuse('sheetSent');
    try {
      if (given.length > 0) {
        await db
          .insertInto('people.score')
          .values((eb) =>
            given.map(({ criterionId, score, note }) => ({
              tenant_id: tenant(eb),
              sheet_id: sheet.id,
              criterion_id: criterionId,
              score,
              note,
            })),
          )
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'sheet_id', 'criterion_id']).doUpdateSet((eb) => ({
              score: eb.ref('excluded.score'),
              note: eb.ref('excluded.note'),
            })),
          )
          .execute();
      }
      if (body.send) {
        const { n } = await db
          .selectFrom('people.score')
          .select((eb) => eb.fn.countAll<string>().as('n'))
          .where('sheet_id', '=', sheet.id)
          .where('criterion_id', 'in', [...wanted, sheet.id])
          .executeTakeFirstOrThrow();
        if (Number(n) < wanted.size) throw field('scores', 'scoreAll');
      }
      await db
        .updateTable('people.sheet')
        .set((eb) => ({
          comment: body.comment,
          ...(body.send ? { submitted_at: eb.fn<Date>('now', []) } : {}),
          updated_by: by,
        }))
        .where('id', '=', sheet.id)
        .execute();
    } catch (error) {
      if (constraintOf(error) === 'sheet_sent') throw refuse('sheetSent');
      throw error;
    }
    if (body.send) await context.audit.record({ action: 'people.sheet.sent', entityId: sheet.id });
    return toPage(tx, context, candidateId, step);
  }

  async function downloadScoringFile({
    tx,
    context,
    input,
  }: Args<{ params: { candidateId: string; fileId: string } }>) {
    const { candidateId, fileId } = input.params;
    const row = await candidateRows(tx).where('c.id', '=', candidateId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    const member = ((await readPanels(tx, [row.vacancy_id])).get(row.vacancy_id) ?? []).find(
      (one) => one.membership_id === context.membership.id,
    );
    await notApplied(tx, context, [row]);
    const reads =
      vacancy !== undefined &&
      (['sift', 'interview'] as const).some(
        (step) => doesStep(member, step) && scorable(vacancy, row, step),
      );
    if (!reads || hiddenFrom(await blindTo(tx, context), row)) throw deps.notFound();
    const documents = (await readDocuments(tx, [candidateId])).get(candidateId) ?? [];
    if (!documents.some((document) => document.id === fileId)) throw deps.notFound();
    return context.files.send(fileId, { audit: true });
  }

  async function returnSheet({
    tx,
    context,
    input,
  }: Args<{ params: { candidateId: string; sheetId: string } }>): Promise<Candidate> {
    const { candidateId, sheetId } = input.params;
    const row = await hold(tx, candidateId);
    await notApplied(tx, context, [row]);
    const sheet = ((await readSheets(tx, [candidateId])).get(candidateId) ?? []).find(
      (one) => one.id === sheetId,
    );
    if (sheet === undefined) throw deps.notFound();
    if (sheet.sentAt === null) throw refuse('sheetNotSent');
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    if (sheet.step === 'sift' && vacancy?.sift_finished_at !== null) throw refuse('siftOver');
    if (vacancy === undefined || !scorable(vacancy, row, sheet.step)) throw refuse('notAtStep');
    await peopleDb(tx)
      .updateTable('people.sheet')
      .set({ submitted_at: null, updated_by: context.membership.id })
      .where('id', '=', sheetId)
      .execute();
    await context.audit.record({ action: 'people.sheet.returned', entityId: sheetId });
    return toCandidate(tx, context, candidateId);
  }

  /** The most candidates one board compares. A job with more is worked through as a list. */
  const MAX_BOARD = 500;

  async function getScoreBoard({
    tx,
    context,
    input,
  }: Args<{ params: { vacancyId: string }; query: { step: Step } }>): Promise<ScoreBoard> {
    const { vacancyId } = input.params;
    const { step } = input.query;
    const vacancy = (await readVacancies(tx, [vacancyId])).get(vacancyId);
    if (vacancy === undefined) throw deps.notFound();
    await notApplied(tx, context, [{ vacancy_id: vacancyId }]);
    const criteria = usedAt((await readCriteria(tx, [vacancyId])).get(vacancyId) ?? [], step);
    const panel = (await readPanels(tx, [vacancyId])).get(vacancyId) ?? [];
    const at = await candidateRows(tx)
      .where('c.vacancy_id', '=', vacancyId)
      .where((eb) =>
        eb.or([
          eb('s.kind', '=', step),
          eb.exists(
            eb
              .selectFrom('people.sheet as h')
              .select('h.id')
              .whereRef('h.candidate_id', '=', 'c.id')
              .where('h.step', '=', step)
              .where('h.submitted_at', 'is not', null),
          ),
        ]),
      )
      .orderBy('c.number')
      .limit(MAX_BOARD)
      .execute();
    const sheets = await readSheets(
      tx,
      at.map((row) => row.id),
    );
    const blind = await blindTo(tx, context);
    const known = await namesShown(deps, tx, blind, at);
    return {
      step,
      scoreWords: vacancy.score_words,
      scorersNeeded:
        step === 'sift'
          ? vacancy.scorers_needed
          : panel.filter((member) => doesStep(member, step)).length,
      criteria: criteria.map(({ id, name, weight }) => ({ id, name, weight })),
      hidden: blind.has(vacancyId),
      candidates: at.map((row) => {
        const all = sheets.get(row.id) ?? [];
        const sent = all.filter((sheet) => sheet.step === step && sheet.sentAt !== null);
        const shown = !owesScores(
          {
            step,
            kind: row.kind,
            siftFinished: vacancy.sift_finished_at !== null,
            panel,
            sheets: all,
          },
          context.membership.id,
        );
        const each = sent.flatMap((sheet) => weighted(sheet, criteria) ?? []);
        return {
          id: row.id,
          number: row.number,
          name: known.get(row.id) ?? null,
          stage: { id: row.stage_id, name: row.stage_name, kind: row.kind },
          scored: sent.length,
          shown,
          averages: criteria.map((criterion) =>
            shown
              ? mean(
                  sent.flatMap(
                    (sheet) =>
                      sheet.scores.find((score) => score.criterionId === criterion.id)?.score ?? [],
                  ),
                )
              : null,
          ),
          average: shown ? panelAverage(sent, criteria) : null,
          spread:
            shown && each.length > 1
              ? Math.round((Math.max(...each) - Math.min(...each)) * 100) / 100
              : null,
        };
      }),
    };
  }

  return {
    listMyScoring,
    getScoring,
    saveScoring,
    downloadScoringFile,
    returnSheet,
    getScoreBoard,
  };
}
