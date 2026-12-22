// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Impact as grants reaches it (#397): the figures a grantee gives in a
// progress report go to Impact's own server, in the request that sends the
// report. While Impact is off they stay in the report alone.

import { moduleOn } from '@pixel-scientists/domain/platform';
import type { GrantsDependencies } from '@pixel-scientists/grants/server';
import { reportFigureHandlers } from '@pixel-scientists/impact/server';

const figures = reportFigureHandlers();

type Caller = Parameters<typeof figures.takeReportFigures>[1];

type SwitchTables = { 'app.tenant_module': { module: string; enabled: boolean } };

export const takeReportFigures: NonNullable<GrantsDependencies['takeReportFigures']> = async (
  tx,
  context,
  report,
) => {
  const stored = await tx
    .$extendTables<SwitchTables>()
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'impact')
    .executeTakeFirst();
  if (!moduleOn('impact', stored?.enabled)) return;
  // The context is the request's own, whose audit takes any module's actions.
  await figures.takeReportFigures(tx, context as Caller, report);
};
