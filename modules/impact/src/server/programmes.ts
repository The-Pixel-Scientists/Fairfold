// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The programmes a target or a result may be for and the progress reports a
// figure may have come from, read through grants, and the indicators a
// progress report form can ask for.

import type {
  AskableIndicatorList,
  IndicatorUnit,
  ProgrammeChoiceList,
  ReportChoiceList,
  ReportChoiceQuery,
} from '../contracts/index.ts';
import { impactDb, type Args, type ImpactDependencies } from './context.ts';

export function programmeHandlers(deps: ImpactDependencies) {
  async function listProgrammeChoices({ tx }: Args<unknown>): Promise<ProgrammeChoiceList> {
    return { programmes: await deps.programmeTitles(tx) };
  }

  async function listReportChoices({
    tx,
    input,
  }: Args<{ query: ReportChoiceQuery }>): Promise<ReportChoiceList> {
    return { reports: [...(await deps.sentReports(tx, input.query.applicationId))] };
  }

  async function listAskableIndicators({ tx }: Args<unknown>): Promise<AskableIndicatorList> {
    const rows = await impactDb(tx)
      .selectFrom('impact.indicator as i')
      .innerJoin('impact.framework as fw', 'fw.id', 'i.framework_id')
      .select([
        'i.framework_id',
        'fw.name as framework',
        'i.id',
        'i.name',
        'i.unit',
        'i.unit_label',
      ])
      .where('fw.archived_at', 'is', null)
      .orderBy('fw.name')
      .orderBy('fw.id')
      .orderBy('i.position')
      .execute();
    return {
      indicators: rows.map((row) => ({
        frameworkId: row.framework_id,
        framework: row.framework,
        indicatorId: row.id,
        name: row.name,
        unit: row.unit as IndicatorUnit,
        unitLabel: row.unit_label,
      })),
    };
  }

  return { listProgrammeChoices, listReportChoices, listAskableIndicators };
}
