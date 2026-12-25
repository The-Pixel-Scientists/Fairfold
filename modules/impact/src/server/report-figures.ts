// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures given in a progress report (#397). A funder's report form can ask
// for an indicator, and sending the report brings each answer here as a
// figure the grantee reported, waiting for a person: nothing counts until
// someone accepts it. Grants calls this in the request that sends the
// report, through the API (ADR 0016).
//
// Sending a report never fails because of an indicator. An answer whose
// indicator is gone, whose framework is archived or whose figure no longer
// suits the unit or the currency stays in the report alone. A report sent back and sent
// again changes the figures nobody has accepted, takes away those it no
// longer gives, and leaves accepted ones as they are.

import { figureProblem, type IndicatorUnit } from '../contracts/index.ts';
import { figure, impactDb, type ImpactContext, type Tx } from './context.ts';

export interface ReportFigures {
  readonly applicationId: string;
  readonly programmeId: string;
  readonly reportId: string;
  readonly covers: { readonly from: string; readonly to: string };
  readonly figures: readonly {
    readonly frameworkId: string;
    readonly indicatorId: string;
    readonly value: number;
    /** What an amount of money is in; null for any other figure. */
    readonly currency: string | null;
  }[];
}

/** Which of these indicators are here, in a framework nobody has archived. */
export async function openIndicators(
  tx: Tx,
  asked: readonly { readonly frameworkId: string; readonly indicatorId: string }[],
): Promise<ReadonlySet<string>> {
  if (asked.length === 0) return new Set();
  const rows = await impactDb(tx)
    .selectFrom('impact.indicator as i')
    .innerJoin('impact.framework as fw', 'fw.id', 'i.framework_id')
    .select(['i.id', 'i.framework_id'])
    .where(
      'i.id',
      'in',
      asked.map(({ indicatorId }) => indicatorId),
    )
    .where('fw.archived_at', 'is', null)
    .execute();
  const frameworks = new Map(rows.map((row) => [row.id, row.framework_id]));
  return new Set(
    asked
      .filter(({ frameworkId, indicatorId }) => frameworks.get(indicatorId) === frameworkId)
      .map(({ indicatorId }) => indicatorId),
  );
}

/** A figure as Impact keeps it, with up to 2 decimal places. */
const rounded = (value: number) => Math.round(value * 100) / 100;

export function reportFigureHandlers() {
  async function takeReportFigures(
    tx: Tx,
    context: Pick<ImpactContext, 'audit' | 'membership'>,
    report: ReportFigures,
  ): Promise<void> {
    const db = impactDb(tx);
    const held = await db
      .selectFrom('impact.reported_figure as f')
      .innerJoin('impact.framework as fw', 'fw.id', 'f.framework_id')
      .select(['f.id', 'f.indicator_id', 'f.state', 'f.value', 'fw.archived_at'])
      .where('f.report_id', '=', report.reportId)
      .forUpdate('f')
      .execute();
    const before = new Map(held.map((row) => [row.indicator_id, row]));

    const ids = report.figures.map(({ indicatorId }) => indicatorId);
    const open =
      ids.length === 0
        ? []
        : await db
            .selectFrom('impact.indicator as i')
            .innerJoin('impact.framework as fw', 'fw.id', 'i.framework_id')
            .select(['i.id', 'i.framework_id', 'i.unit', 'i.currency'])
            .where('i.id', 'in', ids)
            .where('fw.archived_at', 'is', null)
            .forShare()
            .execute();
    const indicators = new Map(open.map((row) => [row.id, row]));

    for (const { indicatorId, value: given, currency } of report.figures) {
      const indicator = indicators.get(indicatorId);
      const value = rounded(given);
      if (indicator === undefined || indicator.currency !== currency) continue;
      if (figureProblem(indicator.unit as IndicatorUnit, value) !== null) continue;
      const old = before.get(indicatorId);
      before.delete(indicatorId);
      if (old === undefined) {
        await add(tx, context, report, indicator.framework_id, indicatorId, value);
      } else if (old.state !== 'accepted') {
        await change(tx, context, { ...old, value: figure(old.value) }, value);
      }
    }

    // What is left was given before and is not now.
    for (const row of before.values()) {
      if (row.state === 'accepted' || row.archived_at !== null) continue;
      await db.deleteFrom('impact.reported_figure').where('id', '=', row.id).execute();
      await context.audit.record({ action: 'impact.figure.withdrawn', entityId: row.id });
    }
  }

  async function add(
    tx: Tx,
    context: Pick<ImpactContext, 'audit' | 'membership'>,
    report: ReportFigures,
    frameworkId: string,
    indicatorId: string,
    value: number,
  ) {
    const { id } = await impactDb(tx)
      .insertInto('impact.reported_figure')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        framework_id: frameworkId,
        indicator_id: indicatorId,
        application_id: report.applicationId,
        programme_id: report.programmeId,
        report_id: report.reportId,
        period_start: report.covers.from,
        period_end: report.covers.to,
        value,
        reported_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'impact.figure.reported',
      entityId: id,
      changes: {
        'impact.reported_figure.indicator_id': { after: indicatorId },
        'impact.reported_figure.application_id': { after: report.applicationId },
        'impact.reported_figure.report_id': { after: report.reportId },
        'impact.reported_figure.period_start': { after: report.covers.from },
        'impact.reported_figure.period_end': { after: report.covers.to },
        'impact.reported_figure.value': { after: value },
      },
    });
  }

  async function change(
    tx: Tx,
    context: Pick<ImpactContext, 'audit' | 'membership'>,
    old: { readonly id: string; readonly state: string; readonly value: number },
    value: number,
  ) {
    if (old.value === value && old.state === 'submitted') return;
    await impactDb(tx)
      .updateTable('impact.reported_figure')
      .set({ value, state: 'submitted', reviewed_by: null, reviewed_at: null })
      .where('id', '=', old.id)
      .execute();
    await context.audit.record({
      action: 'impact.figure.changed',
      entityId: old.id,
      changes: {
        ...(old.value === value
          ? {}
          : { 'impact.reported_figure.value': { before: old.value, after: value } }),
        ...(old.state === 'submitted'
          ? {}
          : { 'impact.reported_figure.state': { before: old.state, after: 'submitted' } }),
      },
    });
  }

  return { takeReportFigures };
}
