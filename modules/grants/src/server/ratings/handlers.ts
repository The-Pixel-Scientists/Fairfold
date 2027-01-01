// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Ratings and scorecards (ADRs 0126 and 0127), matched with their contracts
// in apps/api/src/modules.ts. A rating set by hand is audited with the
// colour and the day it runs to, and never the reason's words.

import { funderToday } from '@pixel-scientists/db';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  ratingCheckKeys,
  ratingMessages,
  scorecardMeasureKeys,
  type GrantRow,
  type Rating,
  type RatingByHandInput,
  type RatingRulesInput,
  type SavedRatingRules,
  type Scorecard,
  type SubmissionRating,
} from '../../contracts/index.ts';
import { baseConverter } from '../currency.ts';
import { partUpdatedAt } from '../last-change.ts';
import { submittedApplication } from '../notes/application.ts';
import type { Args, GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { ratingOn, readRatingFacts, readRules } from './read.ts';
import { countRatings, monthEndsBefore, monthsBefore, ratedOn, rowOf } from './scorecard.ts';
import { ratingDb } from './tables.ts';

type Submission = { params: { submissionId: string } };

/** How many months the chart shows before today. */
const MONTHS = 11;

/** The furthest off the last day of a rating set by hand may be. */
const MOST_MONTHS = 12;

export function ratingHandlers(
  deps: Pick<GrantsDependencies, 'payments' | 'notFound' | 'refuse'> & {
    /** Every grant as the register lists it, so the scorecard counts and adds up the same ones. */
    readonly registerRows: (tx: Tx) => Promise<readonly GrantRow[]>;
  },
) {
  async function getScorecard({
    tx,
    input,
  }: Args<{ query: { programme?: string | undefined } }>): Promise<Scorecard> {
    const programmeId = input.query.programme;
    const today = await funderToday(tx);
    const { rules } = await readRules(tx);
    const facts = await readRatingFacts(tx, deps, programmeId === undefined ? {} : { programmeId });
    const converter = await baseConverter(tx);
    const listed = (await deps.registerRows(tx)).filter(
      ({ programme }) => programmeId === undefined || programme.id === programmeId,
    );
    const rows = new Map(listed.map((row) => [row.id, row]));
    const inBase = (grantId: string, amountMinor: number) => {
      const row = rows.get(grantId);
      return row === undefined
        ? null
        : (converter.toBase({ amountMinor, currency: row.currency })?.amountMinor ?? null);
    };

    // Each day's ratings are worked out once, however many lines use them.
    const byDay = new Map<string, ReturnType<typeof ratedOn>>();
    const ratedBy = (day: string) => {
      const found = byDay.get(day) ?? ratedOn(facts, rules, day);
      byDay.set(day, found);
      return found;
    };
    const lineOf = (
      line: { id: string | null; title: string },
      grants: typeof facts,
    ): Scorecard['all'] => {
      const live = grants.filter(({ id }) => ratedBy(today).has(id));
      const sum = (pick: (row: GrantRow) => number) =>
        live.reduce((total, { id }) => {
          const row = rows.get(id);
          return total + (row === undefined ? 0 : (inBase(id, pick(row)) ?? 0));
        }, 0);
      return rowOf(line, grants, ratedBy, rules, today, inBase, {
        awardedMinor: sum((row) => row.awardMinor),
        paidMinor: sum((row) => row.paidMinor),
      });
    };

    const programmes = [
      ...new Map(listed.map(({ programme }) => [programme.id, programme])).values(),
    ].sort((a, b) => a.title.localeCompare(b.title, LANGUAGE));
    return {
      today,
      currency: converter.base,
      all: lineOf({ id: null, title: 'Every programme' }, facts),
      programmes: programmes
        .map((programme) =>
          lineOf(
            programme,
            facts.filter((grant) => grant.programmeId === programme.id),
          ),
        )
        .filter(({ live }) => live > 0),
      months: [...monthEndsBefore(today, MONTHS), today].map((day) => ({
        day,
        ...countRatings([...ratedBy(day).values()]),
      })),
      // Read last: toBase above notes each currency it had no rate for.
      missingRates: [...converter.missing],
    };
  }

  async function read(tx: Tx, submissionId: string): Promise<SubmissionRating> {
    const { rules } = await readRules(tx);
    const [grant] = await readRatingFacts(tx, deps, { applicationIds: [submissionId] });
    const updatedAt = await partUpdatedAt(tx, 'rating', submissionId);
    if (grant === undefined) return { current: null, history: [], updatedAt };
    return {
      current: ratingOn(grant, rules, await funderToday(tx)),
      history: grant.byHand.map(({ rating, reason, until, by, at, endedAt }) => ({
        rating,
        reason,
        until,
        by,
        at,
        endedAt,
      })),
      updatedAt,
    };
  }

  async function submission(tx: Tx, submissionId: string, lock = false) {
    if ((await submittedApplication(tx, submissionId, { lock })) === undefined) {
      throw deps.notFound();
    }
  }

  /** Whether the applicant's personal data was erased, after which nothing is written about them. */
  async function applicantErased(tx: Tx, submissionId: string): Promise<boolean> {
    const row = await ratingDb(tx)
      .selectFrom('grants.application')
      .select((eb) =>
        eb.fn<boolean>('party.is_erased', ['tenant_id', 'applicant_person_id']).as('erased'),
      )
      .where('id', '=', submissionId)
      .executeTakeFirst();
    return row?.erased === true;
  }

  async function getGrantRating({ tx, input }: Args<Submission>): Promise<SubmissionRating> {
    await submission(tx, input.params.submissionId);
    return read(tx, input.params.submissionId);
  }

  /**
   * Ends the rating set by hand, if there is one, and answers its colour. One
   * whose last day has gone by makes way for the next, and answers nothing:
   * it had stopped counting, so nobody ended it.
   */
  async function end(tx: Tx, submissionId: string, actor: string): Promise<Rating | undefined> {
    const ended = await ratingDb(tx)
      .updateTable('grants.rating_by_hand')
      .set((eb) => ({ ended_at: eb.fn<Date>('now', []), ended_by: actor }))
      .where('application_id', '=', submissionId)
      .where('ended_at', 'is', null)
      .returning((eb) => ['rating', eb.cast<string>('until_on', 'text').as('until_on')])
      .executeTakeFirst();
    return ended !== undefined && ended.until_on >= (await funderToday(tx))
      ? ended.rating
      : undefined;
  }

  async function setGrantRating({
    tx,
    context,
    input,
  }: Args<Submission & { body: RatingByHandInput }>): Promise<SubmissionRating> {
    const { submissionId } = input.params;
    const { rating, reason, until } = input.body;
    await submission(tx, submissionId, true);
    const today = await funderToday(tx);
    const wrong =
      until < today
        ? ratingMessages.untilPast
        : until > monthsBefore(today, -MOST_MONTHS)
          ? ratingMessages.untilFar
          : null;
    if (wrong !== null) {
      throw deps.refuse(400, wrong, [{ field: 'body.until', message: wrong }]);
    }
    const now = await read(tx, submissionId);
    if (now.current === null) throw deps.refuse(409, ratingMessages.notLive);
    // Asked twice, such as by a second press, the second time changes nothing.
    const set = now.current.byHand;
    if (set?.rating === rating && set.reason === reason && set.until === until) return now;
    if (await applicantErased(tx, submissionId)) throw deps.refuse(409, ratingMessages.erased);
    const actor = context.membership.id;
    const before = await end(tx, submissionId, actor);
    await ratingDb(tx)
      .insertInto('grants.rating_by_hand')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: submissionId,
        rating,
        explanation: reason,
        until_on: until,
        created_by: actor,
      }))
      .execute();
    await context.audit.record({
      action: 'grants.application.rating_set',
      entityId: submissionId,
      changes: {
        'grants.rating_by_hand.rating': {
          ...(before === undefined ? {} : { before }),
          after: rating,
        },
        'grants.rating_by_hand.until_on': { after: until },
      },
    });
    return read(tx, submissionId);
  }

  async function clearGrantRating({
    tx,
    context,
    input,
  }: Args<Submission>): Promise<SubmissionRating> {
    const { submissionId } = input.params;
    await submission(tx, submissionId, true);
    const before = await end(tx, submissionId, context.membership.id);
    // Asked twice, the second time changes nothing.
    if (before !== undefined) {
      await context.audit.record({
        action: 'grants.application.rating_cleared',
        entityId: submissionId,
        changes: { 'grants.rating_by_hand.rating': { before } },
      });
    }
    return read(tx, submissionId);
  }

  async function getRatingRules({ tx }: Args<unknown>): Promise<SavedRatingRules> {
    const { rules, updatedAt } = await readRules(tx);
    return { ...rules, updatedAt };
  }

  async function setRatingRules({
    tx,
    context,
    input,
  }: Args<{ body: RatingRulesInput }>): Promise<SavedRatingRules> {
    const { rules: before } = await readRules(tx);
    const { checks, measures } = input.body;
    const values = {
      checks: JSON.stringify(checks),
      measures: JSON.stringify(measures),
      updated_by: context.membership.id,
    };
    const { id } = await ratingDb(tx)
      .insertInto('grants.rating_setting')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    const said = ({ on, amber, red }: { on: boolean; amber: number; red: number }) =>
      on ? `amber ${String(amber)}, red ${String(red)}` : 'off';
    await context.audit.record({
      action: 'grants.rating_setting.changed',
      entityId: id,
      changes: {
        'grants.rating_setting.checks': {
          before: ratingCheckKeys.map((key) => `${key}: ${said(before.checks[key])}`),
          after: ratingCheckKeys.map((key) => `${key}: ${said(checks[key])}`),
        },
        'grants.rating_setting.measures': {
          before: scorecardMeasureKeys.map((key) => `${key}: ${said(before.measures[key])}`),
          after: scorecardMeasureKeys.map((key) => `${key}: ${said(measures[key])}`),
        },
      },
    });
    return getRatingRules({ tx, context, input });
  }

  return {
    getScorecard,
    getGrantRating,
    setGrantRating,
    clearGrantRating,
    getRatingRules,
    setRatingRules,
  };
}
