// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Vacancies: what the job is, how its candidates are chosen, and where it
// stands. What was approved cannot change after it is advertised, and how
// blind the shortlisting is cannot change once anyone may have applied.
// Changing the pay or the number of posts on an approved vacancy sends it
// back to be approved again.

import { searchPattern } from '@pixel-scientists/domain/platform';
import type {
  FormQuestion,
  Named,
  PanelMember,
  QuestionsInput,
  SalaryPeriod,
  SelectionInput,
  StageKind,
  Vacancy,
  VacancyChoices,
  VacancyInput,
  VacancyPage,
  VacancyQuery,
  VacancyStatus,
  VacancySummary,
} from '../contracts/index.ts';
import { formatSalary } from '../contracts/index.ts';
import { canSee, type FormDefinition } from '@pixel-scientists/domain/forms';

import { blindTo } from './blind.ts';
import {
  beforeMoment,
  encodeCursor,
  helpers,
  iso,
  isoOrNull,
  NO_NAME,
  PAGE,
  peopleDb,
  tenant,
  tenantOf,
  toMillisecond,
  unique,
  type Args,
  type PeopleContext,
  type PeopleDependencies,
  type Tx,
} from './context.ts';
import { lastOf } from './last-changes.ts';
import { moving } from './moves.ts';
import { readCriteria, readPanels } from './scores.ts';
import { inUse, readLists, readRules, readStages } from './settings.ts';

export interface VacancyParams {
  readonly params: { readonly vacancyId: string };
}

const columns = [
  'id',
  'title',
  'reference',
  'summary',
  'description',
  'place',
  'hours',
  'contract_id',
  'salary_from_minor',
  'salary_to_minor',
  'currency',
  'salary_per',
  'salary_note',
  'posts',
  'business_case',
  'closes_at',
  'form_id',
  'hidden_fields',
  'blind',
  'scorers_needed',
  'referees_wanted',
  'score_words',
  'lead_membership_id',
  'status',
  'approval_request_id',
  'opened_at',
  'closed_at',
  'sift_finished_at',
  'created_at',
  'updated_at',
] as const;

const rows = (tx: Tx) => peopleDb(tx).selectFrom('people.vacancy').select(columns);

export type VacancyRow = Awaited<ReturnType<ReturnType<typeof rows>['executeTakeFirstOrThrow']>>;

/** A vacancy's row, held until the request ends so its status cannot move under a change. */
export async function holdVacancy(tx: Tx, vacancyId: string): Promise<VacancyRow | undefined> {
  return rows(tx).where('id', '=', vacancyId).forUpdate().executeTakeFirst();
}

export async function readVacancies(
  tx: Tx,
  ids: readonly string[],
): Promise<ReadonlyMap<string, VacancyRow>> {
  if (ids.length === 0) return new Map();
  const found = await rows(tx).where('id', 'in', unique(ids)).execute();
  return new Map(found.map((row) => [row.id, row]));
}

/** Whether people can still apply for it. */
export const takesApplications = (
  row: Pick<VacancyRow, 'status' | 'closes_at'>,
  now: Date,
): boolean => row.status === 'open' && (row.closes_at === null || row.closes_at > now);

/** The form's questions staff may see, in its own order. */
const askedOf = (definition: FormDefinition | null) =>
  definition?.sections.flatMap((section) =>
    section.fields.flatMap((field) =>
      field.type !== 'content' && canSee(field, 'staff') ? [field] : [],
    ),
  ) ?? [];

const minor = (value: string | null): number | null => (value === null ? null : Number(value));

export function vacancyHandlers(deps: PeopleDependencies) {
  const { refuse, field, place, now } = helpers(deps);
  const { jobsAppliedFor, notApplied, leftToOthers } = moving(deps);

  async function readRow(tx: Tx, vacancyId: string): Promise<VacancyRow> {
    const row = await rows(tx).where('id', '=', vacancyId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function held(tx: Tx, vacancyId: string): Promise<VacancyRow> {
    const row = await holdVacancy(tx, vacancyId);
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /** Candidates of each vacancy, by the kind of stage they are at. */
  async function standing(tx: Tx, vacancyIds: readonly string[]) {
    if (vacancyIds.length === 0) return new Map<string, Partial<Record<StageKind, number>>>();
    const counted = await peopleDb(tx)
      .selectFrom('people.candidate as c')
      .innerJoin('people.stage as s', 's.id', 'c.stage_id')
      .select((eb) => ['c.vacancy_id', 's.kind', eb.fn.countAll<string>().as('n')])
      .where('c.vacancy_id', 'in', [...vacancyIds])
      .groupBy(['c.vacancy_id', 's.kind'])
      .execute();
    const found = new Map<string, Partial<Record<StageKind, number>>>();
    for (const row of counted) {
      found.set(row.vacancy_id, { ...found.get(row.vacancy_id), [row.kind]: Number(row.n) });
    }
    return found;
  }

  /** How many people applied for each vacancy, each counted once however often they did. */
  async function applicants(tx: Tx, vacancyIds: readonly string[]) {
    if (vacancyIds.length === 0) return new Map<string, number>();
    const counted = await peopleDb(tx)
      .selectFrom('people.candidate')
      .select((eb) => [
        'vacancy_id',
        // A cleared record names nobody, so each of those still counts.
        eb.fn.count<string>(eb.fn.coalesce('person_id', 'id')).distinct().as('n'),
      ])
      .where('vacancy_id', 'in', [...vacancyIds])
      .groupBy('vacancy_id')
      .execute();
    return new Map(counted.map((row) => [row.vacancy_id, Number(row.n)]));
  }

  async function summaries(tx: Tx, page: readonly VacancyRow[]): Promise<VacancySummary[]> {
    const ids = page.map((row) => row.id);
    const people = await standing(tx, ids);
    const applied = await applicants(tx, ids);
    const names = await deps.memberNames(
      tx,
      unique(page.flatMap(({ lead_membership_id: lead }) => (lead === null ? [] : [lead]))),
    );
    return page.map((row) => {
      const at = people.get(row.id) ?? {};
      const lead = row.lead_membership_id;
      return {
        id: row.id,
        title: row.title,
        reference: row.reference,
        status: row.status as VacancyStatus,
        posts: row.posts,
        closesAt: isoOrNull(row.closes_at),
        openedAt: isoOrNull(row.opened_at),
        closedAt: isoOrNull(row.closed_at),
        siftFinishedAt: isoOrNull(row.sift_finished_at),
        lead: lead === null ? null : { id: lead, name: names.get(lead) ?? NO_NAME },
        applied: applied.get(row.id) ?? 0,
        toSift: at.sift ?? 0,
        atInterview: at.interview ?? 0,
        atOffer: at.offer ?? 0,
        hired: at.hired ?? 0,
        updatedAt: iso(row.updated_at),
      };
    });
  }

  /** The panel, with how many candidates each has scored and still has to. */
  async function panelOf(tx: Tx, row: VacancyRow): Promise<PanelMember[]> {
    const db = peopleDb(tx);
    const panel = (await readPanels(tx, [row.id])).get(row.id) ?? [];
    if (panel.length === 0) return [];
    const names = await deps.memberNames(
      tx,
      panel.map((member) => member.membership_id),
    );
    const sent = await db
      .selectFrom('people.sheet as s')
      .innerJoin('people.panel_member as p', 'p.id', 's.panel_member_id')
      .innerJoin('people.candidate as c', 'c.id', 's.candidate_id')
      .innerJoin('people.stage as g', 'g.id', 'c.stage_id')
      .select((eb) => ['p.id', 's.step', 'g.kind', eb.fn.countAll<string>().as('n')])
      .where('p.vacancy_id', '=', row.id)
      .where('s.submitted_at', 'is not', null)
      .groupBy(['p.id', 's.step', 'g.kind'])
      .execute();
    const at = (await standing(tx, [row.id])).get(row.id) ?? {};
    const count = (id: string, step: string, kind?: string) =>
      sent
        .filter(
          (line) =>
            line.id === id && line.step === step && (kind === undefined || line.kind === kind),
        )
        .reduce((sum, line) => sum + Number(line.n), 0);
    return panel.map((member) => ({
      id: member.id,
      membershipId: member.membership_id,
      name: names.get(member.membership_id) ?? null,
      sifts: member.sifts,
      interviews: member.interviews,
      siftSent: count(member.id, 'sift'),
      siftToDo:
        member.sifts && row.sift_finished_at === null
          ? (at.sift ?? 0) - count(member.id, 'sift', 'sift')
          : 0,
      interviewSent: count(member.id, 'interview'),
      interviewToDo: member.interviews
        ? (at.interview ?? 0) - count(member.id, 'interview', 'interview')
        : 0,
    }));
  }

  async function approvalOf(
    tx: Tx,
    context: PeopleContext,
    requestId: string | null,
  ): Promise<Vacancy['approval']> {
    if (requestId === null) return null;
    const db = peopleDb(tx);
    const request = await db
      .selectFrom('app.approval_request')
      .select(['requested_by', 'requested_at', 'required_approvals', 'status'])
      .where('id', '=', requestId)
      .executeTakeFirst();
    if (request === undefined) return null;
    const decisions = await db
      .selectFrom('app.approval_decision')
      .select(['decided_by', 'outcome'])
      .where('request_id', '=', requestId)
      .execute();
    const names = await deps.memberNames(tx, [request.requested_by]);
    return {
      askedBy: names.get(request.requested_by) ?? null,
      askedAt: iso(request.requested_at),
      standing: request.status,
      needed: request.required_approvals,
      given: decisions.filter((decision) => decision.outcome === 'approve').length,
      mine: request.requested_by === context.membership.id,
      decided: decisions.some((decision) => decision.decided_by === context.membership.id),
    };
  }

  async function wantedBy(tx: Tx, vacancyId: string): Promise<Vacancy['documents']> {
    const wanted = await peopleDb(tx)
      .selectFrom('people.wanted_document as w')
      .innerJoin('people.list_item as i', 'i.id', 'w.item_id')
      .select(['w.item_id', 'i.name', 'w.required'])
      .where('w.vacancy_id', '=', vacancyId)
      .orderBy('i.position')
      .orderBy('i.id')
      .execute();
    return wanted.map((row) => ({ itemId: row.item_id, name: row.name, required: row.required }));
  }

  const questionsOf = (tx: Tx, vacancyId: string) =>
    peopleDb(tx)
      .selectFrom('people.question')
      .select(['id', 'words', 'listen_for', 'criterion_id', 'updated_at'])
      .where('vacancy_id', '=', vacancyId)
      .orderBy('position')
      .orderBy('id')
      .execute();

  async function toVacancy(tx: Tx, context: PeopleContext, vacancyId: string): Promise<Vacancy> {
    const db = peopleDb(tx);
    const row = await readRow(tx, vacancyId);
    const [summary] = await summaries(tx, [row]);
    if (summary === undefined) throw deps.notFound();
    const rules = await readRules(tx);
    const { currency } = await tenantOf(tx);
    const lists = await readLists(tx);
    const criteria = (await readCriteria(tx, [row.id])).get(row.id) ?? [];
    const questions = await questionsOf(tx, row.id);
    const scored = new Set(
      criteria.length === 0
        ? []
        : (
            await db
              .selectFrom('people.score')
              .select('criterion_id')
              .distinct()
              .where(
                'criterion_id',
                'in',
                criteria.map((criterion) => criterion.id),
              )
              .execute()
          ).map((score) => score.criterion_id),
    );
    const counted = await db
      .selectFrom('people.candidate')
      .select((eb) => ['stage_id', eb.fn.countAll<string>().as('n')])
      .where('vacancy_id', '=', row.id)
      .groupBy('stage_id')
      .execute();
    const at = new Map(counted.map((line) => [line.stage_id, Number(line.n)]));
    const contract = lists.find((item) => item.id === row.contract_id);
    const formTitle = row.form_id === null ? null : await deps.forms.title(tx, row.form_id);
    const definition = row.form_id === null ? null : await deps.forms.questions(tx, row.form_id);
    const hidden = new Set(row.hidden_fields);
    // What the panel asks and listens for is not told to somebody it will ask.
    const appliedMyself = (await jobsAppliedFor(tx, context)).includes(row.id);
    return {
      ...summary,
      summary: row.summary,
      description: row.description,
      place: row.place,
      hours: row.hours,
      contract: contract === undefined ? null : { id: contract.id, name: contract.name },
      salaryFromMinor: minor(row.salary_from_minor),
      salaryToMinor: minor(row.salary_to_minor),
      currency: row.currency ?? currency,
      salaryPer: row.salary_per as Vacancy['salaryPer'],
      salaryNote: row.salary_note,
      businessCase: row.business_case,
      form:
        row.form_id === null
          ? null
          : { id: row.form_id, name: formTitle ?? 'A form that is no longer available' },
      documents: await wantedBy(tx, row.id),
      blind: row.blind,
      scorersNeeded: row.scorers_needed,
      refereesWanted: row.referees_wanted,
      scoreWords: row.score_words,
      hiddenFields: row.hidden_fields,
      formQuestions: askedOf(definition).map((asked): FormQuestion => ({
        id: asked.id,
        label: asked.label,
        hidden: hidden.has(asked.id),
        identifies: !canSee(asked, 'blind_reviewer'),
      })),
      criteria: criteria.map((criterion) => ({
        id: criterion.id,
        name: criterion.name,
        guidance: appliedMyself ? '' : criterion.guidance,
        essential: criterion.essential,
        atSift: criterion.at_sift,
        atInterview: criterion.at_interview,
        weight: criterion.weight,
        scored: scored.has(criterion.id),
      })),
      panel: await panelOf(tx, row),
      questions: (appliedMyself ? [] : questions).map((question) => ({
        id: question.id,
        words: question.words,
        listenFor: question.listen_for,
        criterionId: question.criterion_id,
      })),
      questionsUpdatedAt: iso(lastOf(questions)),
      stages: (await readStages(tx))
        .filter((stage) => stage.archived_at === null || at.has(stage.id))
        .map((stage) => ({
          id: stage.id,
          name: stage.name,
          kind: stage.kind,
          candidates: at.get(stage.id) ?? 0,
        })),
      approval: await approvalOf(tx, context, row.approval_request_id),
      needsApproval: rules?.needs_approval ?? true,
      hiddenFromMe: (await blindTo(tx, context)).has(row.id),
      appliedMyself,
      removable: summary.applied === 0,
      createdAt: iso(row.created_at),
    };
  }

  /** Vacancies with someone still in them, open or not. */
  const LIVE: readonly VacancyStatus[] = ['draft', 'asked', 'approved', 'open'];

  async function listVacancies({ tx, input }: Args<{ query: VacancyQuery }>): Promise<VacancyPage> {
    const { status, words, cursor } = input.query;
    const after = place(cursor);
    const db = peopleDb(tx);
    let query = db.selectFrom('people.vacancy as v');
    if (words !== undefined && words !== '') {
      const like = searchPattern(words);
      query = query.where((eb) =>
        eb.or([eb('v.title', '~*', like), eb('v.reference', '~*', like)]),
      );
    }
    const live = query.where((eb) =>
      eb.or([
        eb('v.status', 'in', [...LIVE]),
        eb.and([
          eb('v.status', '=', 'closed'),
          eb.exists(
            eb
              .selectFrom('people.candidate as c')
              .select('c.id')
              .whereRef('c.vacancy_id', '=', 'v.id')
              .where('c.ended_at', 'is', null),
          ),
        ]),
      ]),
    );
    const tally = await query
      .select((eb) => ['v.status', eb.fn.countAll<string>().as('n')])
      .groupBy('v.status')
      .execute();
    const { n: liveCount } = await live
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    const count = (wanted: VacancyStatus) =>
      Number(tally.find((line) => line.status === wanted)?.n ?? 0);
    const counts = {
      live: Number(liveCount),
      draft: count('draft'),
      asked: count('asked'),
      approved: count('approved'),
      open: count('open'),
      closed: count('closed'),
      cancelled: count('cancelled'),
    };
    const wanted =
      status === 'live'
        ? live
        : status === undefined
          ? query
          : query.where('v.status', '=', status);
    const found = await wanted
      .select(columns.map((column) => `v.${column}` as const))
      .$if(after !== null, (page) =>
        page.where((eb) =>
          after === null ? eb.val(true) : beforeMoment(eb, 'v.created_at', 'v.id', after),
        ),
      )
      .orderBy((eb) => toMillisecond(eb, 'v.created_at'), 'desc')
      .orderBy('v.id')
      .limit(PAGE + 1)
      .execute();
    const page = found.slice(0, PAGE);
    const last = page.at(-1);
    return {
      counts,
      items: await summaries(tx, page),
      total:
        status === undefined
          ? tally.reduce((sum, line) => sum + Number(line.n), 0)
          : counts[status],
      nextCursor:
        found.length > PAGE && last !== undefined
          ? encodeCursor({ at: iso(last.created_at), id: last.id })
          : null,
    };
  }

  async function getVacancyChoices({ tx }: Args<unknown>): Promise<VacancyChoices> {
    const lists = await readLists(tx);
    return {
      forms: [...(await deps.forms.options(tx))],
      leads: [...(await deps.leads(tx))],
      scorers: [...(await deps.scorers(tx))],
      contracts: inUse(lists, 'contract'),
      documents: inUse(lists, 'document'),
      currency: (await tenantOf(tx)).currency,
    };
  }

  async function getVacancy({ tx, context, input }: Args<VacancyParams>): Promise<Vacancy> {
    return toVacancy(tx, context, input.params.vacancyId);
  }

  /** The columns the input gives, once everything it names is there to name. */
  async function valuesOf(tx: Tx, input: VacancyInput, kept?: VacancyRow) {
    const lists = await readLists(tx);
    const known = (list: 'contract' | 'document', id: string) =>
      inUse(lists, list).some((item) => item.id === id);
    if (
      input.contractId !== null &&
      input.contractId !== kept?.contract_id &&
      !known('contract', input.contractId)
    ) {
      throw field('contractId', 'itemGone');
    }
    const had = new Set(
      kept === undefined ? [] : (await wantedBy(tx, kept.id)).map((wanted) => wanted.itemId),
    );
    if (input.documents.some(({ itemId }) => !had.has(itemId) && !known('document', itemId))) {
      throw field('documents', 'itemGone');
    }
    if (
      input.formId !== null &&
      input.formId !== kept?.form_id &&
      !(await deps.forms.takes(tx, input.formId))
    ) {
      throw field('formId', 'noForm');
    }
    const has = (members: readonly Named[], id: string) => members.some((one) => one.id === id);
    if (
      input.leadId !== null &&
      input.leadId !== kept?.lead_membership_id &&
      !has(await deps.leads(tx), input.leadId)
    ) {
      throw field('leadId', 'noMember');
    }
    const paid = input.salaryFromMinor !== null || input.salaryToMinor !== null;
    return {
      title: input.title,
      reference: input.reference,
      summary: input.summary,
      description: input.description,
      place: input.place,
      hours: input.hours,
      contract_id: input.contractId,
      salary_from_minor: input.salaryFromMinor,
      salary_to_minor: input.salaryToMinor,
      currency: paid ? (kept?.currency ?? (await tenantOf(tx)).currency) : null,
      salary_per: input.salaryPer,
      salary_note: input.salaryNote,
      posts: input.posts,
      business_case: input.businessCase,
      closes_at: input.closesAt === null ? null : new Date(input.closesAt),
      form_id: input.formId,
      lead_membership_id: input.leadId,
    };
  }

  async function writeDocuments(
    tx: Tx,
    vacancyId: string,
    by: string,
    documents: VacancyInput['documents'],
  ): Promise<void> {
    const db = peopleDb(tx);
    await db.deleteFrom('people.wanted_document').where('vacancy_id', '=', vacancyId).execute();
    const wanted = [...new Map(documents.map((line) => [line.itemId, line])).values()];
    if (wanted.length === 0) return;
    await db
      .insertInto('people.wanted_document')
      .values((eb) =>
        wanted.map(({ itemId, required }) => ({
          tenant_id: tenant(eb),
          vacancy_id: vacancyId,
          item_id: itemId,
          required,
          created_by: by,
        })),
      )
      .execute();
  }

  async function createVacancy({
    tx,
    context,
    input,
  }: Args<{ body: VacancyInput }>): Promise<Vacancy> {
    const rules = await readRules(tx);
    if (rules === null) throw refuse('notSetUp');
    const by = context.membership.id;
    const values = await valuesOf(tx, input.body);
    const { id } = await peopleDb(tx)
      .insertInto('people.vacancy')
      .values((eb) => ({
        tenant_id: tenant(eb),
        ...values,
        blind: rules.blind,
        scorers_needed: rules.scorers_needed,
        score_words: rules.score_words,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeDocuments(tx, id, by, input.body.documents);
    await deps.recordConfig(tx, by, 'people.vacancy', id, input.body);
    await context.audit.record({ action: 'people.vacancy.created', entityId: id });
    return toVacancy(tx, context, id);
  }

  /** A cancelled vacancy never changes, and one being approved waits. */
  function changeable(row: VacancyRow): void {
    if (row.status === 'cancelled') throw refuse('vacancyCancelled');
    if (row.status === 'asked') throw refuse('beingApproved');
  }

  async function updateVacancy({
    tx,
    context,
    input,
  }: Args<VacancyParams & { body: VacancyInput }>): Promise<Vacancy> {
    const { vacancyId } = input.params;
    const row = await held(tx, vacancyId);
    changeable(row);
    if (row.status === 'closed') throw refuse('vacancyEnded');
    await leftToOthers(tx, context, vacancyId);
    const values = await valuesOf(tx, input.body, row);
    const { needs_approval: needsApproval = true } = (await readRules(tx)) ?? {};
    const approvedAs =
      values.posts !== row.posts ||
      values.salary_from_minor !== minor(row.salary_from_minor) ||
      values.salary_to_minor !== minor(row.salary_to_minor) ||
      values.salary_per !== row.salary_per ||
      values.contract_id !== row.contract_id;
    if (row.opened_at !== null) {
      if (values.form_id !== row.form_id) throw field('formId', 'advertised');
      if (approvedAs && row.approval_request_id !== null) throw refuse('advertised');
      if (values.summary === '') throw field('summary', 'notReady');
      if (
        values.closes_at !== null &&
        values.closes_at.getTime() !== row.closes_at?.getTime() &&
        values.closes_at <= now()
      ) {
        throw field('closesAt', 'closesPast');
      }
    }
    const again = row.status === 'approved' && approvedAs && needsApproval;
    const by = context.membership.id;
    await peopleDb(tx)
      .updateTable('people.vacancy')
      .set({
        ...values,
        // The panel's hidden questions are the old form's.
        ...(values.form_id === row.form_id ? {} : { hidden_fields: [] }),
        ...(again ? { status: 'draft' } : {}),
        updated_by: by,
      })
      .where('id', '=', vacancyId)
      .execute();
    await writeDocuments(tx, vacancyId, by, input.body.documents);
    await deps.recordConfig(tx, by, 'people.vacancy', vacancyId, input.body);
    const pay = (from: number | null, to: number | null, per: string, currency: string | null) =>
      formatSalary({
        salaryFromMinor: from,
        salaryToMinor: to,
        salaryPer: per as SalaryPeriod,
        currency: currency ?? '',
      }) || null;
    const [payBefore, payAfter] = [
      pay(minor(row.salary_from_minor), minor(row.salary_to_minor), row.salary_per, row.currency),
      pay(values.salary_from_minor, values.salary_to_minor, values.salary_per, values.currency),
    ];
    await context.audit.record({
      action: 'people.vacancy.changed',
      entityId: vacancyId,
      changes: {
        // The pay in words, as the advert has it: one figure means nothing without the others.
        ...(payBefore === payAfter
          ? {}
          : { 'people.vacancy.salary_from_minor': { before: payBefore, after: payAfter } }),
        ...(values.salary_note === row.salary_note
          ? {}
          : {
              'people.vacancy.salary_note': {
                before: row.salary_note || null,
                after: values.salary_note || null,
              },
            }),
        ...(values.title === row.title ? {} : { 'people.vacancy.title': {} }),
        ...(values.posts === row.posts
          ? {}
          : { 'people.vacancy.posts': { before: row.posts, after: values.posts } }),
        ...(values.closes_at?.getTime() === row.closes_at?.getTime()
          ? {}
          : {
              'people.vacancy.closes_at': {
                before: isoOrNull(row.closes_at),
                after: isoOrNull(values.closes_at),
              },
            }),
        ...(again ? { 'people.vacancy.status': { before: 'approved', after: 'draft' } } : {}),
      },
    });
    return toVacancy(tx, context, vacancyId);
  }

  async function copyVacancy({ tx, context, input }: Args<VacancyParams>): Promise<Vacancy> {
    const db = peopleDb(tx);
    const row = await readRow(tx, input.params.vacancyId);
    // A copy would hand them the questions.
    await leftToOthers(tx, context, row.id);
    const rules = await readRules(tx);
    if (rules === null) throw refuse('notSetUp');
    const by = context.membership.id;
    const lists = await readLists(tx);
    const live = new Set(lists.flatMap((item) => (item.archived_at === null ? [item.id] : [])));
    const formId =
      row.form_id !== null && (await deps.forms.takes(tx, row.form_id)) ? row.form_id : null;
    const leads = await deps.leads(tx);
    const { id } = await db
      .insertInto('people.vacancy')
      .values((eb) => ({
        tenant_id: tenant(eb),
        title: row.title,
        reference: '',
        summary: row.summary,
        description: row.description,
        place: row.place,
        hours: row.hours,
        contract_id: row.contract_id !== null && live.has(row.contract_id) ? row.contract_id : null,
        salary_from_minor: row.salary_from_minor,
        salary_to_minor: row.salary_to_minor,
        currency: row.currency,
        salary_per: row.salary_per,
        salary_note: row.salary_note,
        posts: row.posts,
        form_id: formId,
        hidden_fields: formId === null ? [] : row.hidden_fields,
        blind: row.blind,
        scorers_needed: row.scorers_needed,
        referees_wanted: row.referees_wanted,
        // What the scores mean now, not when the first one was written.
        score_words: rules.score_words,
        lead_membership_id:
          leads.find((member) => member.id === row.lead_membership_id)?.id ?? null,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeDocuments(
      tx,
      id,
      by,
      (await wantedBy(tx, row.id)).filter((wanted) => live.has(wanted.itemId)),
    );
    const criteria = new Map<string, string>();
    for (const [position, criterion] of (
      (await readCriteria(tx, [row.id])).get(row.id) ?? []
    ).entries()) {
      const { id: copied } = await db
        .insertInto('people.criterion')
        .values((eb) => ({
          tenant_id: tenant(eb),
          vacancy_id: id,
          name: criterion.name,
          guidance: criterion.guidance,
          essential: criterion.essential,
          at_sift: criterion.at_sift,
          at_interview: criterion.at_interview,
          weight: criterion.weight,
          position,
          created_by: by,
          updated_by: by,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      criteria.set(criterion.id, copied);
    }
    const scorers = new Set((await deps.scorers(tx)).map((member) => member.id));
    const panel = ((await readPanels(tx, [row.id])).get(row.id) ?? []).filter((member) =>
      scorers.has(member.membership_id),
    );
    if (panel.length > 0) {
      await db
        .insertInto('people.panel_member')
        .values((eb) =>
          panel.map((member) => ({
            tenant_id: tenant(eb),
            vacancy_id: id,
            membership_id: member.membership_id,
            sifts: member.sifts,
            interviews: member.interviews,
            created_by: by,
            updated_by: by,
          })),
        )
        .execute();
    }
    const questions = await questionsOf(tx, row.id);
    if (questions.length > 0) {
      await db
        .insertInto('people.question')
        .values((eb) =>
          questions.map((question, position) => ({
            tenant_id: tenant(eb),
            vacancy_id: id,
            criterion_id:
              question.criterion_id === null ? null : (criteria.get(question.criterion_id) ?? null),
            words: question.words,
            listen_for: question.listen_for,
            position,
            created_by: by,
            updated_by: by,
          })),
        )
        .execute();
    }
    await deps.recordConfig(tx, by, 'people.vacancy', id, { copiedFrom: row.id });
    await context.audit.record({ action: 'people.vacancy.created', entityId: id });
    return toVacancy(tx, context, id);
  }

  async function writeCriteria(
    tx: Tx,
    by: string,
    vacancyId: string,
    inputs: SelectionInput['criteria'],
  ): Promise<void> {
    const db = peopleDb(tx);
    const stored = new Map(
      ((await readCriteria(tx, [vacancyId])).get(vacancyId) ?? []).map((row) => [row.id, row]),
    );
    const kept = new Map(inputs.flatMap((input) => (input.id === null ? [] : [[input.id, input]])));
    if ([...kept.keys()].some((id) => !stored.has(id))) throw field('criteria', 'itemGone');
    const scored =
      stored.size === 0
        ? []
        : await db
            .selectFrom('people.score as p')
            .innerJoin('people.sheet as s', 's.id', 'p.sheet_id')
            .select(['p.criterion_id', 's.step'])
            .distinct()
            .where('p.criterion_id', 'in', [...stored.keys()])
            .execute();
    for (const { criterion_id: id, step } of scored) {
      const [was, input] = [stored.get(id), kept.get(id)];
      if (
        input === undefined ||
        input.name !== was?.name ||
        input.essential !== was.essential ||
        input.weight !== was.weight ||
        !(step === 'sift' ? input.atSift : input.atInterview)
      ) {
        throw field('criteria', 'scored');
      }
    }
    const gone = [...stored.keys()].filter((id) => !kept.has(id));
    if (gone.length > 0) {
      // A question that listened for it stays, for nothing in particular.
      await db
        .updateTable('people.question')
        .set({ criterion_id: null, updated_by: by })
        .where('criterion_id', 'in', gone)
        .execute();
      await db.deleteFrom('people.criterion').where('id', 'in', gone).execute();
    }
    for (const [position, input] of inputs.entries()) {
      const values = {
        name: input.name,
        guidance: input.guidance,
        essential: input.essential,
        at_sift: input.atSift,
        at_interview: input.atInterview,
        weight: input.weight,
        position,
        updated_by: by,
      };
      if (input.id === null) {
        await db
          .insertInto('people.criterion')
          .values((eb) => ({
            tenant_id: tenant(eb),
            vacancy_id: vacancyId,
            ...values,
            created_by: by,
          }))
          .execute();
      } else {
        await db.updateTable('people.criterion').set(values).where('id', '=', input.id).execute();
      }
    }
  }

  async function writePanel(
    tx: Tx,
    by: string,
    vacancyId: string,
    inputs: SelectionInput['panel'],
  ): Promise<void> {
    const db = peopleDb(tx);
    const stored = (await readPanels(tx, [vacancyId])).get(vacancyId) ?? [];
    const kept = new Map(inputs.map((input) => [input.membershipId, input]));
    const has = new Map(stored.map((member) => [member.membership_id, member]));
    const scorers = new Set((await deps.scorers(tx)).map((member) => member.id));
    if ([...kept.keys()].some((id) => !has.has(id) && !scorers.has(id))) {
      throw field('panel', 'notPanel');
    }
    const scored =
      stored.length === 0
        ? []
        : await db
            .selectFrom('people.sheet')
            .select(['panel_member_id', 'step'])
            .distinct()
            .where(
              'panel_member_id',
              'in',
              stored.map((member) => member.id),
            )
            .execute();
    for (const member of stored) {
      const input = kept.get(member.membership_id);
      for (const { panel_member_id: id, step } of scored) {
        if (id === member.id && !(step === 'sift' ? input?.sifts : input?.interviews)) {
          throw field('panel', 'panelScored');
        }
      }
      if (input === undefined) {
        await db.deleteFrom('people.panel_member').where('id', '=', member.id).execute();
      } else if (input.sifts !== member.sifts || input.interviews !== member.interviews) {
        await db
          .updateTable('people.panel_member')
          .set({ sifts: input.sifts, interviews: input.interviews, updated_by: by })
          .where('id', '=', member.id)
          .execute();
      }
    }
    const added = inputs.filter((input) => !has.has(input.membershipId));
    if (added.length === 0) return;
    await db
      .insertInto('people.panel_member')
      .values((eb) =>
        added.map((input) => ({
          tenant_id: tenant(eb),
          vacancy_id: vacancyId,
          membership_id: input.membershipId,
          sifts: input.sifts,
          interviews: input.interviews,
          created_by: by,
          updated_by: by,
        })),
      )
      .execute();
  }

  const same = (one: readonly string[], other: readonly string[]): boolean =>
    one.length === other.length && one.every((value) => other.includes(value));

  async function saveVacancySelection({
    tx,
    context,
    input,
  }: Args<VacancyParams & { body: SelectionInput }>): Promise<Vacancy> {
    const { vacancyId } = input.params;
    const { body } = input;
    const row = await held(tx, vacancyId);
    if (row.status === 'cancelled') throw refuse('vacancyCancelled');
    // What counts, by how much and who scores it is part of choosing between them.
    await notApplied(tx, context, [{ vacancy_id: vacancyId }]);
    const hidden = unique(body.hiddenFields);
    // Someone may have applied, so what the panel is not told cannot change under them.
    if (row.opened_at !== null && (body.blind !== row.blind || !same(hidden, row.hidden_fields))) {
      throw refuse('advertised');
    }
    if (!same(hidden, row.hidden_fields)) {
      const definition = row.form_id === null ? null : await deps.forms.questions(tx, row.form_id);
      const asked = new Set(askedOf(definition).map((question) => question.id));
      if (hidden.some((id) => !asked.has(id))) throw field('hiddenFields', 'fieldGone');
    }
    const by = context.membership.id;
    await peopleDb(tx)
      .updateTable('people.vacancy')
      .set({
        blind: body.blind,
        scorers_needed: body.scorersNeeded,
        referees_wanted: body.refereesWanted,
        hidden_fields: hidden,
        updated_by: by,
      })
      .where('id', '=', vacancyId)
      .execute();
    await writeCriteria(tx, by, vacancyId, body.criteria);
    await writePanel(tx, by, vacancyId, body.panel);
    await deps.recordConfig(tx, by, 'people.vacancy', vacancyId, body);
    await context.audit.record({
      action: 'people.vacancy.changed',
      entityId: vacancyId,
      changes: {
        'people.vacancy.blind': { before: row.blind, after: body.blind },
        'people.vacancy.scorers_needed': { before: row.scorers_needed, after: body.scorersNeeded },
        'people.vacancy.referees_wanted': {
          before: row.referees_wanted,
          after: body.refereesWanted,
        },
      },
    });
    return toVacancy(tx, context, vacancyId);
  }

  async function saveVacancyQuestions({
    tx,
    context,
    input,
  }: Args<VacancyParams & { body: QuestionsInput }>): Promise<Vacancy> {
    const { vacancyId } = input.params;
    const { questions } = input.body;
    const db = peopleDb(tx);
    const row = await held(tx, vacancyId);
    if (row.status === 'cancelled') throw refuse('vacancyCancelled');
    await leftToOthers(tx, context, vacancyId);
    const stored = new Set((await questionsOf(tx, vacancyId)).map((question) => question.id));
    const kept = new Set(questions.flatMap(({ id }) => (id === null ? [] : [id])));
    const criteria = new Set(
      ((await readCriteria(tx, [vacancyId])).get(vacancyId) ?? []).map((criterion) => criterion.id),
    );
    if (
      [...kept].some((id) => !stored.has(id)) ||
      questions.some(({ criterionId: id }) => id !== null && !criteria.has(id))
    ) {
      throw field('questions', 'itemGone');
    }
    const gone = [...stored].filter((id) => !kept.has(id));
    if (gone.length > 0) await db.deleteFrom('people.question').where('id', 'in', gone).execute();
    const by = context.membership.id;
    for (const [position, question] of questions.entries()) {
      const values = {
        criterion_id: question.criterionId,
        words: question.words,
        listen_for: question.listenFor,
        position,
        updated_by: by,
      };
      if (question.id === null) {
        await db
          .insertInto('people.question')
          .values((eb) => ({
            tenant_id: tenant(eb),
            vacancy_id: vacancyId,
            ...values,
            created_by: by,
          }))
          .execute();
      } else {
        await db.updateTable('people.question').set(values).where('id', '=', question.id).execute();
      }
    }
    await deps.recordConfig(tx, by, 'people.vacancy', vacancyId, input.body);
    await context.audit.record({ action: 'people.vacancy.changed', entityId: vacancyId });
    return toVacancy(tx, context, vacancyId);
  }

  async function removeVacancy({ tx, context, input }: Args<VacancyParams>): Promise<undefined> {
    const { vacancyId } = input.params;
    const db = peopleDb(tx);
    const row = await held(tx, vacancyId);
    const used = await db
      .selectFrom('people.candidate')
      .select('id')
      .where('vacancy_id', '=', vacancyId)
      .limit(1)
      .executeTakeFirst();
    if (used !== undefined) throw refuse('vacancyUsed');
    if (row.status === 'asked' && row.approval_request_id !== null) {
      await context.workflow.withdraw(row.approval_request_id, 'changes_needed');
    }
    await context.audit.record({ action: 'people.vacancy.removed', entityId: vacancyId });
    for (const table of [
      'people.slot',
      'people.question',
      'people.wanted_document',
      'people.panel_member',
      'people.criterion',
    ] as const) {
      // Every table here has this column, which is all that is read.
      await db
        .deleteFrom(table as 'people.question')
        .where('vacancy_id', '=', vacancyId)
        .execute();
    }
    await db.deleteFrom('people.vacancy').where('id', '=', vacancyId).execute();
    return undefined;
  }

  return {
    toVacancy,
    summaries,
    held,
    handlers: {
      listVacancies,
      getVacancyChoices,
      createVacancy,
      getVacancy,
      updateVacancy,
      copyVacancy,
      saveVacancySelection,
      saveVacancyQuestions,
      removeVacancy,
    },
  };
}
