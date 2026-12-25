// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risk register (#198), matched with its contracts in
// apps/api/src/modules.ts. A risk's details may change; its reviews are only
// ever added, so its history is whole. Each change is audited with ids,
// keys, scores and dates, never the words staff wrote.

import type { Permission } from '@pixel-scientists/domain/platform';

import { applicantNames } from '../applicants.ts';
import { riskBand, riskMessages } from '../../contracts/index.ts';
import type {
  Risk,
  RiskDetailsInput,
  RiskInput,
  RiskList,
  RiskRegister,
  RiskRegisterQuery,
  RiskReview,
  RiskReviewInput,
  RiskRow,
  RiskStatus,
} from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { funderToday } from '@pixel-scientists/db';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type RiskTables = {
  'grants.risk': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    category: string;
    title: string;
    description: string;
    owner_id: string | null;
    created_by: string;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
    updated_by: string;
  };
  'grants.risk_review': {
    id: Generated<string>;
    tenant_id: string;
    risk_id: string;
    likelihood: number;
    impact: number;
    status: string;
    mitigation: string;
    review_on: string | null;
    reviewed_by: string;
    created_at: Generated<Date>;
  };
  'grants.application': {
    id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    round_id: string;
    status: string;
  };
  'grants.round': { id: string; title: string; programme_id: string };
  'grants.programme': { id: string; title: string };
  'grants.decision': { application_id: string; outcome: string; amount_minor: string | null };
};

const riskDb = (tx: Tx) => tx.$extendTables<RiskTables>();

// The audited fields, by their classified column ids.
const CATEGORY = 'grants.risk.category';
const OWNER = 'grants.risk.owner_id';
const RISK = 'grants.risk.id';
const LIKELIHOOD = 'grants.risk_review.likelihood';
const IMPACT = 'grants.risk_review.impact';
const STATUS = 'grants.risk_review.status';
const REVIEW_ON = 'grants.risk_review.review_on';

const READ = 'grants.applications.read';

type Submission = { params: { submissionId: string } };
type OneRisk = { params: { submissionId: string; riskId: string } };

const statusOrder: Record<RiskStatus, number> = { open: 0, managed: 1, closed: 2 };

interface ReviewRow {
  id: string;
  risk_id: string;
  likelihood: number;
  impact: number;
  status: string;
  mitigation: string;
  review_on: string | null;
  reviewed_by: string;
  created_at: Date;
}

/** Every review of these risks, newest first. */
async function reviewsOf(tx: Tx, riskIds: readonly string[]): Promise<ReviewRow[]> {
  if (riskIds.length === 0) return [];
  return riskDb(tx)
    .selectFrom('grants.risk_review')
    .select(['id', 'risk_id', 'likelihood', 'impact', 'status', 'mitigation', 'reviewed_by'])
    .select((eb) => [eb.cast<string | null>('review_on', 'text').as('review_on'), 'created_at'])
    .where('risk_id', 'in', riskIds)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
}

const byStanding = (
  a: { status: RiskStatus; rating: number },
  b: { status: RiskStatus; rating: number },
) => statusOrder[a.status] - statusOrder[b.status] || b.rating - a.rating;

export function riskHandlers(
  deps: Pick<MessageDependencies, 'notFound' | 'refuse'> & {
    readonly membersWith: (tx: Tx, permission: Permission) => Promise<readonly string[]>;
  },
) {
  async function applicationOf(tx: Tx, submissionId: string, lock = false) {
    const application = await submittedApplication(tx, submissionId, { lock });
    if (application === undefined) throw deps.notFound();
    return application;
  }

  async function checkOwner(tx: Tx, ownerId: string | null | undefined) {
    if (ownerId === null || ownerId === undefined) return;
    if (!(await deps.membersWith(tx, READ)).includes(ownerId)) {
      throw deps.refuse(400, riskMessages.ownerCannotView, [
        { field: 'body.ownerId', message: riskMessages.ownerCannotView },
      ]);
    }
  }

  async function view(tx: Tx, applicationId: string): Promise<RiskList> {
    const risks = await riskDb(tx)
      .selectFrom('grants.risk')
      .select(['id', 'category', 'title', 'description', 'owner_id', 'created_at', 'updated_at'])
      .where('application_id', '=', applicationId)
      .execute();
    const reviews = await reviewsOf(
      tx,
      risks.map((risk) => risk.id),
    );
    const names = await namesOf(tx, [
      ...risks.flatMap((risk) => (risk.owner_id === null ? [] : [risk.owner_id])),
      ...reviews.map((review) => review.reviewed_by),
    ]);
    const toReview = (row: ReviewRow): RiskReview => ({
      id: row.id,
      likelihood: row.likelihood,
      impact: row.impact,
      rating: row.likelihood * row.impact,
      status: row.status as RiskStatus,
      mitigation: row.mitigation,
      reviewOn: row.review_on,
      reviewedBy: { membershipId: row.reviewed_by, name: names.get(row.reviewed_by) ?? null },
      reviewedAt: row.created_at.toISOString(),
    });
    const list = risks.flatMap((risk): Risk[] => {
      const history = reviews.filter((review) => review.risk_id === risk.id).map(toReview);
      const current = history[0];
      if (current === undefined) return [];
      return [
        {
          id: risk.id,
          category: risk.category,
          title: risk.title,
          description: risk.description,
          owner:
            risk.owner_id === null
              ? null
              : { membershipId: risk.owner_id, name: names.get(risk.owner_id) ?? null },
          createdAt: risk.created_at.toISOString(),
          updatedAt: risk.updated_at.toISOString(),
          current,
          history,
        },
      ];
    });
    return {
      risks: list.sort(
        (a, b) => byStanding(a.current, b.current) || a.createdAt.localeCompare(b.createdAt),
      ),
    };
  }

  async function addReview(tx: Tx, riskId: string, review: RiskReviewInput, membershipId: string) {
    await riskDb(tx)
      .insertInto('grants.risk_review')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        risk_id: riskId,
        likelihood: review.likelihood,
        impact: review.impact,
        status: review.status,
        mitigation: review.mitigation ?? '',
        review_on: review.reviewOn ?? null,
        reviewed_by: membershipId,
      }))
      .execute();
  }

  async function riskOn(tx: Tx, applicationId: string, riskId: string) {
    const risk = await riskDb(tx)
      .selectFrom('grants.risk')
      .select(['id', 'category', 'owner_id'])
      .where('id', '=', riskId)
      .where('application_id', '=', applicationId)
      .forUpdate()
      .executeTakeFirst();
    if (risk === undefined) throw deps.notFound();
    return risk;
  }

  async function listRisks({ tx, input }: NoteArgs<Submission>): Promise<RiskList> {
    const application = await applicationOf(tx, input.params.submissionId);
    return view(tx, application.id);
  }

  async function addRisk({
    tx,
    context,
    input,
  }: NoteArgs<Submission & { body: RiskInput }>): Promise<RiskList> {
    const application = await applicationOf(tx, input.params.submissionId, true);
    const { category, title, description = '', ownerId = null, review } = input.body;
    await checkOwner(tx, ownerId);
    const risk = await riskDb(tx)
      .insertInto('grants.risk')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        category,
        title,
        description,
        owner_id: ownerId,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await addReview(tx, risk.id, review, context.membership.id);
    await context.audit.record({
      action: 'grants.application.risk_added',
      entityId: application.id,
      changes: {
        [RISK]: { after: risk.id },
        [CATEGORY]: { after: category },
        [OWNER]: { after: ownerId },
        [LIKELIHOOD]: { after: review.likelihood },
        [IMPACT]: { after: review.impact },
        [STATUS]: { after: review.status },
        [REVIEW_ON]: { after: review.reviewOn ?? null },
      },
    });
    return view(tx, application.id);
  }

  async function changeRisk({
    tx,
    context,
    input,
  }: NoteArgs<OneRisk & { body: RiskDetailsInput }>): Promise<RiskList> {
    const application = await applicationOf(tx, input.params.submissionId, true);
    const risk = await riskOn(tx, application.id, input.params.riskId);
    const { category, title, description = '', ownerId = null } = input.body;
    await checkOwner(tx, ownerId);
    await riskDb(tx)
      .updateTable('grants.risk')
      .set({ category, title, description, owner_id: ownerId, updated_by: context.membership.id })
      .where('id', '=', risk.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.risk_changed',
      entityId: application.id,
      changes: {
        [RISK]: { before: risk.id, after: risk.id },
        [CATEGORY]: { before: risk.category, after: category },
        [OWNER]: { before: risk.owner_id, after: ownerId },
      },
    });
    return view(tx, application.id);
  }

  async function reviewRisk({
    tx,
    context,
    input,
  }: NoteArgs<OneRisk & { body: RiskReviewInput }>): Promise<RiskList> {
    const application = await applicationOf(tx, input.params.submissionId, true);
    const risk = await riskOn(tx, application.id, input.params.riskId);
    const [before] = await reviewsOf(tx, [risk.id]);
    await addReview(tx, risk.id, input.body, context.membership.id);
    await context.audit.record({
      action: 'grants.application.risk_reviewed',
      entityId: application.id,
      changes: {
        [RISK]: { before: risk.id, after: risk.id },
        [LIKELIHOOD]: { before: before?.likelihood ?? null, after: input.body.likelihood },
        [IMPACT]: { before: before?.impact ?? null, after: input.body.impact },
        [STATUS]: { before: before?.status ?? null, after: input.body.status },
        [REVIEW_ON]: { before: before?.review_on ?? null, after: input.body.reviewOn ?? null },
      },
    });
    return view(tx, application.id);
  }

  async function getRiskRegister({
    tx,
    input,
  }: NoteArgs<{ query: RiskRegisterQuery }>): Promise<RiskRegister> {
    const { organisation, status = 'live' } = input.query;
    const db = riskDb(tx);
    let query = db
      .selectFrom('grants.risk as k')
      .innerJoin('grants.application as a', 'a.id', 'k.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .leftJoin('grants.decision as d', 'd.application_id', 'a.id')
      .select((eb) => [
        'k.id',
        'k.category',
        'k.title',
        'k.owner_id',
        'a.id as application_id',
        // The grantee: the organisation, or the person for an individual's grant (#209).
        eb.fn
          .coalesce('a.organisation_id', 'a.applicant_person_id')
          .$notNull()
          .as('organisation_id'),
        'r.id as round_id',
        'r.title as round_title',
        'p.id as programme_id',
        'p.title as programme_title',
        'd.outcome',
        'd.amount_minor',
      ])
      .where('a.status', '<>', 'draft');
    if (organisation !== undefined) query = query.where('a.organisation_id', '=', organisation);
    const risks = await query.execute();
    const reviews = await reviewsOf(
      tx,
      risks.map((risk) => risk.id),
    );
    const latest = new Map<string, ReviewRow[]>();
    for (const review of reviews) {
      latest.set(review.risk_id, [...(latest.get(review.risk_id) ?? []), review]);
    }
    const [organisations, names] = await Promise.all([
      applicantNames(
        tx,
        risks.map((risk) => risk.organisation_id),
      ),
      namesOf(
        tx,
        risks.flatMap((risk) => (risk.owner_id === null ? [] : [risk.owner_id])),
      ),
    ]);
    const orgNames = organisations;
    const today = await funderToday(tx);
    const all = risks.flatMap((risk): RiskRow[] => {
      const [current, previous] = latest.get(risk.id) ?? [];
      if (current === undefined) return [];
      return [
        {
          id: risk.id,
          category: risk.category,
          title: risk.title,
          owner:
            risk.owner_id === null
              ? null
              : { membershipId: risk.owner_id, name: names.get(risk.owner_id) ?? null },
          likelihood: current.likelihood,
          impact: current.impact,
          rating: current.likelihood * current.impact,
          status: current.status as RiskStatus,
          reviewOn: current.review_on,
          reviewedAt: current.created_at.toISOString(),
          previousRating: previous === undefined ? null : previous.likelihood * previous.impact,
          submission: {
            id: risk.application_id,
            organisation: {
              id: risk.organisation_id,
              name: orgNames.get(risk.organisation_id) ?? '',
            },
            programme: { id: risk.programme_id, title: risk.programme_title },
            round: { id: risk.round_id, title: risk.round_title },
            awarded: risk.outcome === 'accepted' && risk.amount_minor !== null,
          },
        },
      ];
    });
    const live = (row: RiskRow) => row.status !== 'closed';
    const totals = {
      open: all.filter((row) => row.status === 'open').length,
      managed: all.filter((row) => row.status === 'managed').length,
      closed: all.filter((row) => row.status === 'closed').length,
      serious: all.filter(
        (row) => row.status === 'open' && ['high', 'severe'].includes(riskBand(row.rating)),
      ).length,
      overdue: all.filter((row) => live(row) && row.reviewOn !== null && row.reviewOn < today)
        .length,
    };
    const shown = all.filter((row) =>
      status === 'all' ? true : status === 'live' ? live(row) : row.status === status,
    );
    return { risks: shown.sort(byStanding), totals };
  }

  return { listRisks, addRisk, changeRisk, reviewRisk, getRiskRegister };
}
