// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Impact as grants reaches it (#397): the figures a grantee gives in a
// progress report go to Impact's own server, in the request that sends the
// report. While Impact is off they stay in the report alone. A programme's
// set-up file asks which of its report form's indicators are here.

import { moduleOn } from '@pixel-scientists/domain/platform';
import type { GrantsDependencies } from '@pixel-scientists/grants/server';
import { openIndicators, reportFigureHandlers } from '@pixel-scientists/impact/server';

import type { TenantTransaction } from '../database.ts';

const figures = reportFigureHandlers();

type Caller = Parameters<typeof figures.takeReportFigures>[1];

type SwitchTables = { 'app.tenant_module': { module: string; enabled: boolean } };

async function impactOn(tx: TenantTransaction): Promise<boolean> {
  const stored = await tx
    .$extendTables<SwitchTables>()
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'impact')
    .executeTakeFirst();
  return moduleOn('impact', stored?.enabled);
}

export const indicatorsHere: NonNullable<GrantsDependencies['indicatorsHere']> = async (
  tx,
  asked,
) => ((await impactOn(tx)) ? openIndicators(tx, asked) : new Set());

export const takeReportFigures: NonNullable<GrantsDependencies['takeReportFigures']> = async (
  tx,
  context,
  report,
) => {
  if (!(await impactOn(tx))) return;
  // The context is the request's own, whose audit takes any module's actions.
  await figures.takeReportFigures(tx, context as Caller, report);
};
