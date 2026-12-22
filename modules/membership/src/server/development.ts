// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What staff read of members' professional development: who has logged what
// in a year, and one member's record with its evidence. Reading someone's
// record is itself recorded, because it can say how they see their own work.

import type {
  DevelopmentPage,
  DevelopmentQuery,
  DevelopmentYear,
  DevelopmentYearQuery,
  ReviewStatus,
} from '../contracts/index.ts';
import {
  helpers,
  iso,
  membershipDb,
  PAGE,
  paged,
  pastMoment,
  toMillisecond,
  type Args,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { yearFor, type Year } from './development-reads.ts';
import type { OnMember } from './members.ts';
import { memberReads, memberRows } from './rows.ts';
import { readRules, type RulesRow } from './settings.ts';
import { developmentYear, developmentYearFrom } from './terms.ts';

export function developmentHandlers(deps: MembershipDependencies) {
  const { refuse, place, today: todayFor } = helpers(deps);
  const reads = memberReads(deps);

  /** The rules, or the refusal where the organisation does not record development. */
  async function rulesFor(tx: Tx): Promise<RulesRow> {
    const rules = await readRules(tx);
    if (rules === null) throw refuse('notSetUp');
    if (!rules.development) throw refuse('noDevelopment');
    return rules;
  }

  /** The year asked for, or the one running now. */
  async function yearAsked(tx: Tx, rules: RulesRow, year: number | undefined): Promise<Year> {
    return year === undefined
      ? developmentYear(await todayFor(tx), rules.development_month)
      : developmentYearFrom(year, rules.development_month);
  }

  /** Everyone whose own membership a year could hold a record for, with what they logged in it. */
  const developmentRows = (tx: Tx, year: Year) =>
    membershipDb(tx)
      .selectFrom('membership.member as m')
      .innerJoin('membership.grade as g', 'g.id', 'm.grade_id')
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom('membership.activity as a')
            .select((own) => [
              own.fn.coalesce(own.fn.sum<string>('a.amount'), own.val('0')).as('done'),
              own.fn.countAll<string>().as('activities'),
            ])
            .whereRef('a.member_id', '=', 'm.id')
            .where('a.done_on', '>=', year.startsOn)
            .where('a.done_on', '<=', year.endsOn)
            .as('did'),
        (join) => join.onTrue(),
      )
      .select((eb) => [
        'm.id',
        'm.created_at',
        'g.name as grade_name',
        'g.development_target',
        'did.done',
        'did.activities',
        eb
          .exists(
            eb
              .selectFrom('membership.plan as p')
              .select('p.id')
              .whereRef('p.member_id', '=', 'm.id')
              .where('p.starts_on', '=', year.startsOn),
          )
          .as('has_plan'),
        eb
          .selectFrom('membership.review_member as rm')
          .innerJoin('membership.review as r', 'r.id', 'rm.review_id')
          .select('rm.status')
          .whereRef('rm.member_id', '=', 'm.id')
          .orderBy('r.created_at', 'desc')
          .limit(1)
          .as('review'),
      ])
      .where('m.person_id', 'is not', null)
      .where('m.status', '=', 'member')
      .where('m.joined_on', '<=', year.endsOn);

  async function searchMemberDevelopment({
    tx,
    input,
  }: Args<{ body: DevelopmentQuery }>): Promise<DevelopmentPage> {
    const { year: asked, words, grade, progress, cursor } = input.body;
    const after = place(cursor);
    const rules = await rulesFor(tx);
    const year = await yearAsked(tx, rules, asked);
    let query = developmentRows(tx, year);
    if (words !== undefined && words !== '') {
      const matching = [...(await deps.partiesMatching(tx, words))];
      query = query.where((eb) =>
        eb.or([
          eb('m.number', '=', words),
          ...(matching.length === 0 ? [] : [eb('m.person_id', 'in', matching)]),
        ]),
      );
    }
    if (grade !== undefined) query = query.where('m.grade_id', '=', grade);
    // Someone looked for by name or grade shows whatever they logged. Otherwise
    // only those with a target, or something logged, are worth a line.
    else if (words === undefined || words === '') {
      query = query.where((eb) =>
        eb.or([eb('g.development_target', 'is not', null), eb('did.activities', '>', '0')]),
      );
    }
    if (progress === 'none') query = query.where('did.done', '=', '0');
    if (progress === 'met') query = query.whereRef('did.done', '>=', 'g.development_target');
    if (progress === 'behind') {
      query = query.where('did.done', '>', '0').whereRef('did.done', '<', 'g.development_target');
    }
    const totals = await query
      .clearSelect()
      .select((eb) => [
        eb.fn.countAll<string>().as('total'),
        eb.fn.count<string>('g.development_target').as('with_target'),
        eb.fn
          .countAll<string>()
          .filterWhere('did.done', '>=', eb.ref('g.development_target'))
          .as('met'),
      ])
      .executeTakeFirstOrThrow();
    const rows = await (
      after === null
        ? query
        : query.where((eb) => pastMoment(eb, 'm.created_at', 'm.id', after, 'newest'))
    )
      .orderBy((eb) => toMillisecond(eb, 'm.created_at'), 'desc')
      .orderBy('m.id')
      .limit(PAGE + 1)
      .execute();
    const { items, nextCursor } = paged(rows, (row) => ({ at: iso(row.created_at), id: row.id }));
    const members = await reads.labels(
      tx,
      items.map((row) => row.id),
    );
    return {
      items: items.map((row) => ({
        member: members.get(row.id) ?? reads.unknown(row.id),
        grade: row.grade_name,
        done: Number(row.done),
        target: row.development_target === null ? null : Number(row.development_target),
        activities: Number(row.activities),
        hasPlan: Boolean(row.has_plan),
        review: row.review as ReviewStatus | null,
      })),
      total: Number(totals.total),
      nextCursor,
      ...year,
      unit: rules.development_unit,
      met: Number(totals.met),
      withTarget: Number(totals.with_target),
    };
  }

  async function getMemberDevelopment({
    tx,
    context,
    input,
  }: Args<OnMember & { query: DevelopmentYearQuery }>): Promise<DevelopmentYear> {
    const rules = await rulesFor(tx);
    const row = await memberRows(tx)
      .where('m.id', '=', input.params.memberId)
      .where('m.person_id', 'is not', null)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    await context.audit.read({ action: 'membership.development.read', entityId: row.id });
    return yearFor(tx, row, await yearAsked(tx, rules, input.query.year), rules);
  }

  async function downloadMemberEvidence({
    tx,
    context,
    input,
  }: Args<OnMember<{ fileId: string }>>) {
    const { memberId, fileId } = input.params;
    const evidence = await membershipDb(tx)
      .selectFrom('membership.evidence')
      .select('id')
      .where('member_id', '=', memberId)
      .where('file_id', '=', fileId)
      .executeTakeFirst();
    if (evidence === undefined) throw deps.notFound();
    return context.files.send(fileId, { audit: true });
  }

  return { handlers: { searchMemberDevelopment, getMemberDevelopment, downloadMemberEvidence } };
}
