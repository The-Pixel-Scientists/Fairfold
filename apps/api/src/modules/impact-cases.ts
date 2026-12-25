// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management as Impact reaches it (ADR 0016, ADR 0092): what a
// service's cases come to over some months, and what a service is called.
// Case Management counts, and keeps back a number that could point to a
// person; nothing here reads a case.

import type { DB } from '@pixel-scientists/db/generated/cases';
import { serviceFigures } from '@pixel-scientists/cases/server';
import { moduleOn } from '@pixel-scientists/domain/platform';
import type { ImpactDependencies } from '@pixel-scientists/impact/server';

type Tables = Pick<DB, 'cases.service'> & {
  'app.tenant_module': { module: string; enabled: boolean };
};

export const caseworkCounts: ImpactDependencies['caseworkCounts'] = async (
  tx,
  serviceId,
  months,
) => {
  const stored = await tx
    .$extendTables<Tables>()
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'cases')
    .executeTakeFirst();
  return moduleOn('cases', stored?.enabled) ? serviceFigures(tx, serviceId, months) : null;
};

export const caseServiceNames: ImpactDependencies['caseServiceNames'] = async (tx, serviceIds) => {
  if (serviceIds.length === 0) return new Map();
  const rows = await tx
    .$extendTables<Tables>()
    .selectFrom('cases.service')
    .select(['id', 'name'])
    .where('id', 'in', serviceIds)
    .execute();
  return new Map(rows.map(({ id, name }) => [id, name]));
};
