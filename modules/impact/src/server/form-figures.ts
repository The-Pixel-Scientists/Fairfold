// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a form's answers come to for the indicators it asks for, and
// recording that as a result (contracts/form-figures.ts). Forms answers for
// the form and adds its answers up (ADR 0016); Impact knows each indicator's
// unit and rule. The figure recorded is worked out here, from the answers as
// they are at that moment, never taken from the request.
//
// Two results from one form for one indicator may not cover the same day, or
// the same answers would count twice. The indicator is locked while that is
// checked, so two people recording at once cannot both pass.

import {
  figureProblem,
  impactMessages,
  impactRefusals,
  MAX_FORM_RESULTS,
  type FormFigureInput,
  type FormFigures,
  type FormFiguresQuery,
  type FormFigureRule,
  type IndicatorAggregation,
  type IndicatorUnit,
  type Result,
} from '../contracts/index.ts';
import {
  impactDb,
  measureOf,
  type Args,
  type FormAnswers,
  type ImpactContext,
  type ImpactDependencies,
} from './context.ts';
import { writeChecks } from './read.ts';
import { addResult } from './results.ts';

const whole: readonly IndicatorUnit[] = ['count', 'people', 'money'];

/** A figure as the unit holds it: whole, or with up to 2 decimal places. Null when nobody answered. */
export function figureFrom(
  rule: FormFigureRule,
  unit: IndicatorUnit,
  { answered, total }: { readonly answered: number; readonly total: number },
): number | null {
  if (answered === 0) return null;
  const value = rule === 'total' ? total : total / answered;
  return whole.includes(unit) ? Math.round(value) : Math.round(value * 100) / 100;
}

export function formFigureHandlers(
  deps: ImpactDependencies,
  getResult: (args: Args<{ params: { resultId: string } }>) => Promise<Result>,
) {
  const checks = writeChecks(deps);

  /** The form's answers added up, for a member who may read its responses; otherwise it reads as missing. */
  async function answers(
    tx: Args<unknown>['tx'],
    context: ImpactContext,
    formId: string,
    days: { readonly from?: string | undefined; readonly to?: string | undefined },
  ): Promise<FormAnswers> {
    const found = context.membership.permissions.has('forms.responses.read')
      ? await deps.formAnswers(tx, formId, days)
      : null;
    if (found === null) throw deps.notFound();
    return found;
  }

  async function getFormFigures({
    tx,
    context,
    input,
  }: Args<{ query: FormFiguresQuery }>): Promise<FormFigures> {
    const { formId, from, to } = input.query;
    const form = await answers(tx, context, formId, { from, to });
    const db = impactDb(tx);
    const ids = form.questions.map(({ indicatorId }) => indicatorId);
    const open =
      ids.length === 0
        ? []
        : await db
            .selectFrom('impact.indicator as i')
            .innerJoin('impact.framework as fw', 'fw.id', 'i.framework_id')
            .select([
              'i.id',
              'i.framework_id',
              'i.name',
              'i.unit',
              'i.unit_label',
              'i.currency',
              'i.aggregation',
              'fw.name as framework',
            ])
            .where('i.id', 'in', ids)
            .where('fw.archived_at', 'is', null)
            .execute();
    const byId = new Map(open.map((row) => [row.id, row]));
    const results = await db
      .selectFrom('impact.result')
      .select((eb) => [
        'id',
        'framework_id',
        'indicator_id',
        eb.cast<string>('period_start', 'text').as('period_start'),
        eb.cast<string>('period_end', 'text').as('period_end'),
        'value',
      ])
      .where('form_id', '=', formId)
      .orderBy('period_end', 'desc')
      .orderBy('id', 'desc')
      .execute();
    return {
      title: form.title,
      more: form.more,
      indicators: form.questions.flatMap((asked) => {
        const row = byId.get(asked.indicatorId);
        if (row === undefined || row.framework_id !== asked.frameworkId) return [];
        // Answers in another currency than the indicator's say nothing about it.
        if (row.currency !== asked.currency) return [];
        const unit = row.unit as IndicatorUnit;
        return [
          {
            frameworkId: row.framework_id,
            framework: row.framework,
            indicatorId: row.id,
            name: row.name,
            ...measureOf(row),
            aggregation: row.aggregation as IndicatorAggregation,
            question: asked.question,
            answered: asked.answered,
            total: figureFrom('total', unit, asked),
            average: figureFrom('average', unit, asked),
          },
        ];
      }),
      results: results.slice(0, MAX_FORM_RESULTS).map((row) => ({
        id: row.id,
        frameworkId: row.framework_id,
        indicatorId: row.indicator_id,
        periodStart: row.period_start,
        periodEnd: row.period_end,
        value: Number(row.value),
      })),
      moreResults: Math.max(0, results.length - MAX_FORM_RESULTS),
    };
  }

  async function recordFormFigure({
    tx,
    context,
    input,
  }: Args<{ body: FormFigureInput }>): Promise<Result> {
    const { formId, indicatorId, programmeId, periodStart, periodEnd, rule, note } = input.body;
    const form = await answers(tx, context, formId, { from: periodStart, to: periodEnd });
    const asked = form.questions.find((question) => question.indicatorId === indicatorId);
    if (asked === undefined) throw checks.field('indicatorId', impactMessages.formIndicator);
    if (periodEnd > (await deps.today(tx))) {
      throw checks.field('periodEnd', impactMessages.formPeriodEnd);
    }
    await checks.openFramework(tx, asked.frameworkId);
    await checks.checkProgramme(tx, programmeId);

    const db = impactDb(tx);
    const indicator = await db
      .selectFrom('impact.indicator')
      .select(['unit', 'currency'])
      .where('framework_id', '=', asked.frameworkId)
      .where('id', '=', indicatorId)
      .forUpdate()
      .executeTakeFirst();
    if (indicator === undefined || indicator.currency !== asked.currency) {
      throw checks.field('indicatorId', impactMessages.formIndicator);
    }
    const covered = await db
      .selectFrom('impact.result')
      .select('id')
      .where('form_id', '=', formId)
      .where('indicator_id', '=', indicatorId)
      .where('period_start', '<=', periodEnd)
      .where('period_end', '>=', periodStart)
      .limit(1)
      .executeTakeFirst();
    if (covered !== undefined) throw deps.refuse(409, impactRefusals.formRecorded);
    if (form.more) throw deps.refuse(409, impactRefusals.tooManyAnswers);

    const unit = indicator.unit as IndicatorUnit;
    const value = figureFrom(rule, unit, asked);
    if (value === null) throw deps.refuse(409, impactRefusals.noAnswers);
    if (figureProblem(unit, value) !== null) throw deps.refuse(409, impactRefusals.valueForUnit);
    const resultId = await addResult(tx, context, {
      frameworkId: asked.frameworkId,
      indicatorId,
      programmeId,
      applicationId: null,
      reportId: null,
      projectId: null,
      formId,
      caseServiceId: null,
      source: 'form',
      periodStart,
      periodEnd,
      value,
      note,
    });
    return getResult({ tx, context, input: { params: { resultId } } });
  }

  return { getFormFigures, recordFormFigure };
}
