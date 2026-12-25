// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a service's cases come to over some months, and recording that as a
// result (contracts/casework-figures.ts, ADR 0092). Case Management counts
// its cases and keeps back a number from 1 to 4 (ADR 0016, ADR 0081); Impact
// knows the framework, its indicators and its outcomes. The number recorded
// is counted here, at that moment, never taken from the request.
//
// Two results from one service for one indicator may not cover the same day,
// or the same people would count twice. The indicator is locked while that
// is checked, so two people recording at once cannot both pass.

import { addDays, addMonths } from '@pixel-scientists/domain/platform';

import {
  CASEWORK_MONTHS,
  impactMessages,
  impactRefusals,
  MAX_CASEWORK_RESULTS,
  type CaseworkFigureInput,
  type CaseworkFigures,
  type CaseworkFiguresQuery,
  type IndicatorUnit,
  type Result,
} from '../contracts/index.ts';
import {
  impactDb,
  type Args,
  type CaseworkCounts,
  type ImpactContext,
  type ImpactDependencies,
} from './context.ts';
import { writeChecks } from './read.ts';
import { addResult } from './results.ts';

const COUNTED: readonly IndicatorUnit[] = ['count', 'people'];

/** The month some months after another, both `YYYY-MM`. */
const monthsAfter = (month: string, by: number) => addMonths(`${month}-01`, by).slice(0, 7);

/** The last day of a month `YYYY-MM`. */
const lastDayOf = (month: string) => addDays(`${monthsAfter(month, 1)}-01`, -1);

export function caseworkFigureHandlers(
  deps: ImpactDependencies,
  getResult: (args: Args<{ params: { resultId: string } }>) => Promise<Result>,
) {
  const checks = writeChecks(deps);

  /** The service's numbers, for a member who may see case figures; otherwise it reads as missing. */
  async function counted(
    tx: Args<unknown>['tx'],
    context: ImpactContext,
    serviceId: string,
    months: { readonly from: string; readonly to: string },
  ): Promise<CaseworkCounts> {
    const found = context.membership.permissions.has('cases.figures.read')
      ? await deps.caseworkCounts(tx, serviceId, months)
      : null;
    if (found === null) throw deps.notFound();
    return found;
  }

  /** The last month that has finished, the latest that can be counted. */
  const lastMonth = async (tx: Args<unknown>['tx']) =>
    monthsAfter((await deps.today(tx)).slice(0, 7), -1);

  /** Refuses months that have not finished, or are too far back to count. */
  function checkMonths(at: 'query' | 'body', from: string, to: string, last: string): void {
    const early = from < monthsAfter(last, 1 - CASEWORK_MONTHS);
    if (!early && to <= last) return;
    const message = impactMessages.monthRange;
    throw deps.refuse(400, message, [{ field: `${at}.${early ? 'from' : 'to'}`, message }]);
  }

  /** Every number that can be recorded: the service's own, then two for each outcome. */
  function countsOf(
    found: CaseworkCounts,
    outcomes: readonly { readonly id: string; readonly name: string }[],
  ): CaseworkFigures['counts'] {
    const whole = (['referred', 'opened', 'closed'] as const).map((measure) => ({
      measure,
      outcomeId: null,
      outcome: null,
      count: found[measure],
    }));
    return [
      ...whole,
      ...outcomes.flatMap(({ id, name }) => {
        const of = found.outcomes.get(id) ?? { reached: 0, partly: 0 };
        const about = { outcomeId: id, outcome: name };
        return [
          { measure: 'reached' as const, ...about, count: of.reached },
          { measure: 'reached_or_partly' as const, ...about, count: of.partly },
        ];
      }),
    ];
  }

  async function getCaseworkFigures({
    tx,
    context,
    input,
  }: Args<{ query: CaseworkFiguresQuery }>): Promise<CaseworkFigures> {
    const { serviceId } = input.query;
    const last = await lastMonth(tx);
    const to = input.query.to ?? last;
    const from = input.query.from ?? to;
    checkMonths('query', from, to, last);
    const found = await counted(tx, context, serviceId, { from, to });

    const db = impactDb(tx);
    const framework =
      found.frameworkId === null
        ? undefined
        : await db
            .selectFrom('impact.framework')
            .select(['id', 'name'])
            .where('id', '=', found.frameworkId)
            .where('archived_at', 'is', null)
            .executeTakeFirst();
    const outcomes =
      framework === undefined
        ? []
        : await db
            .selectFrom('impact.outcome')
            .select(['id', 'name'])
            .where('framework_id', '=', framework.id)
            .orderBy('position')
            .orderBy('id')
            .execute();
    const indicators =
      framework === undefined
        ? []
        : await db
            .selectFrom('impact.indicator')
            .select(['id', 'name', 'outcome_id', 'unit', 'unit_label'])
            .where('framework_id', '=', framework.id)
            .where('unit', 'in', [...COUNTED])
            .orderBy('position')
            .orderBy('id')
            .execute();
    const results = await db
      .selectFrom('impact.result as r')
      .innerJoin('impact.indicator as i', 'i.id', 'r.indicator_id')
      .select((eb) => [
        'r.id',
        'r.framework_id',
        'i.name',
        'i.unit',
        'i.unit_label',
        eb.cast<string>('r.period_start', 'text').as('period_start'),
        eb.cast<string>('r.period_end', 'text').as('period_end'),
        'r.value',
      ])
      .where('r.case_service_id', '=', serviceId)
      .orderBy('r.period_end', 'desc')
      .orderBy('r.id', 'desc')
      .execute();
    return {
      service: found.name,
      framework: framework ?? null,
      lastMonth: last,
      // In the order the framework's own page lists them: by outcome, then by place.
      indicators: outcomes.flatMap((outcome) =>
        indicators
          .filter(({ outcome_id: of }) => of === outcome.id)
          .map((row) => ({
            indicatorId: row.id,
            name: row.name,
            outcome: outcome.name,
            unit: row.unit as IndicatorUnit,
            unitLabel: row.unit_label,
          })),
      ),
      counts: countsOf(found, outcomes),
      results: results.slice(0, MAX_CASEWORK_RESULTS).map((row) => ({
        id: row.id,
        frameworkId: row.framework_id,
        indicator: row.name,
        unit: row.unit as IndicatorUnit,
        unitLabel: row.unit_label,
        periodStart: row.period_start,
        periodEnd: row.period_end,
        value: Number(row.value),
      })),
      moreResults: Math.max(0, results.length - MAX_CASEWORK_RESULTS),
    };
  }

  async function recordCaseworkFigure({
    tx,
    context,
    input,
  }: Args<{ body: CaseworkFigureInput }>): Promise<Result> {
    const { serviceId, indicatorId, measure, outcomeId, from, to, note } = input.body;
    checkMonths('body', from, to, await lastMonth(tx));
    const found = await counted(tx, context, serviceId, { from, to });
    if (found.frameworkId === null) throw deps.refuse(409, impactRefusals.noServiceFramework);
    const frameworkId = found.frameworkId;
    await checks.openFramework(tx, frameworkId);

    const db = impactDb(tx);
    const indicator = await db
      .selectFrom('impact.indicator')
      .select('unit')
      .where('framework_id', '=', frameworkId)
      .where('id', '=', indicatorId)
      .forUpdate()
      .executeTakeFirst();
    if (indicator === undefined || !COUNTED.includes(indicator.unit as IndicatorUnit)) {
      throw checks.field('indicatorId', impactMessages.countIndicator);
    }
    const outcomes =
      outcomeId === null
        ? []
        : await db
            .selectFrom('impact.outcome')
            .select(['id', 'name'])
            .where('framework_id', '=', frameworkId)
            .where('id', '=', outcomeId)
            .execute();
    const wanted = countsOf(found, outcomes).find(
      (one) => one.measure === measure && one.outcomeId === outcomeId,
    );
    if (wanted === undefined) throw checks.field('outcomeId', impactMessages.outcome);

    const [periodStart, periodEnd] = [`${from}-01`, lastDayOf(to)];
    const covered = await db
      .selectFrom('impact.result')
      .select('id')
      .where('case_service_id', '=', serviceId)
      .where('indicator_id', '=', indicatorId)
      .where('period_start', '<=', periodEnd)
      .where('period_end', '>=', periodStart)
      .limit(1)
      .executeTakeFirst();
    if (covered !== undefined) throw deps.refuse(409, impactRefusals.serviceRecorded);
    if (wanted.count === null) throw deps.refuse(409, impactRefusals.tooFewCases);
    const resultId = await addResult(tx, context, {
      frameworkId,
      indicatorId,
      programmeId: null,
      applicationId: null,
      reportId: null,
      projectId: null,
      formId: null,
      caseServiceId: serviceId,
      source: 'casework',
      periodStart,
      periodEnd,
      value: wanted.count,
      note,
    });
    return getResult({ tx, context, input: { params: { resultId } } });
  }

  return { getCaseworkFigures, recordCaseworkFigure };
}
