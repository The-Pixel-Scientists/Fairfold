// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What due diligence's risk signals read from grants (ADR 0016, issue 203):
// for each submitted application, its organisation, the countries its work
// happens in and the amount it asks for; and the progress reports still
// overdue on an organisation's grants. The amount asked is the budget's
// planned total, or the amount awarded when the application has no budget.
// Only released decisions count (rule 8). Read in the caller's transaction,
// so row-level security keeps it to the tenant; nothing while grants is off
// or for a draft. The caller decides whether the member may see them.

import type { Tx } from './programme/tables.ts';

export interface RiskFacts {
  readonly applicationId: string;
  readonly organisationId: string;
  readonly roundName: string;
  /** The countries the work happens in, or those that benefit when none is given. */
  readonly countries: readonly string[];
  /** The amount asked in the round's currency, or null when there is no budget or award. */
  readonly asked: { readonly minor: number; readonly currency: string } | null;
}

export interface OverdueReport {
  readonly organisationId: string;
  readonly applicationId: string;
  readonly title: string;
  readonly dueOn: string;
}

type Tables = {
  'app.tenant_module': { module: string; enabled: boolean };
  'grants.application': {
    id: string;
    organisation_id: string;
    round_id: string;
    status: string;
    submitted_at: Date | null;
  };
  'grants.round': { id: string; title: string; currency: string };
  'grants.application_country': {
    application_id: string;
    country_code: string;
    role: string;
    position: number;
  };
  'grants.budget_line': { application_id: string; planned_minor: string };
  'grants.decision': {
    application_id: string;
    outcome: string;
    amount_minor: string | null;
    released_at: Date | null;
  };
  'grants.progress_report': {
    id: string;
    application_id: string;
    title: string;
    state: string;
    due_on: Date;
  };
};

/** The most applications an organisation's signals look at, newest first. */
const MOST = 50;

const db = (tx: Tx) => tx.$extendTables<Tables>();

async function grantsOn(tx: Tx): Promise<boolean> {
  const on = await db(tx)
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'grants')
    .executeTakeFirst();
  return on?.enabled === true;
}

/** The facts for the applications named, or an organisation's newest submitted ones. */
export async function readRiskFacts(
  tx: Tx,
  filter: { readonly applicationIds: readonly string[] } | { readonly organisationId: string },
): Promise<readonly RiskFacts[]> {
  if ('applicationIds' in filter && filter.applicationIds.length === 0) return [];
  if (!(await grantsOn(tx))) return [];
  let select = db(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select(['a.id', 'a.organisation_id', 'r.title', 'r.currency'])
    .where('a.status', '=', 'submitted')
    .orderBy('a.submitted_at', 'desc')
    .orderBy('a.id')
    .limit(MOST);
  select =
    'applicationIds' in filter
      ? select.where('a.id', 'in', [...new Set(filter.applicationIds)])
      : select.where('a.organisation_id', '=', filter.organisationId);
  const applications = await select.execute();
  if (applications.length === 0) return [];
  const ids = applications.map(({ id }) => id);

  const countries = await db(tx)
    .selectFrom('grants.application_country')
    .select(['application_id', 'country_code', 'role'])
    .where('application_id', 'in', ids)
    .orderBy('role', 'desc')
    .orderBy('position')
    .execute();
  const budgets = await db(tx)
    .selectFrom('grants.budget_line')
    .select((eb) => ['application_id', eb.fn.sum<string>('planned_minor').as('total')])
    .where('application_id', 'in', ids)
    .groupBy('application_id')
    .execute();
  const awards = await db(tx)
    .selectFrom('grants.decision')
    .select(['application_id', 'amount_minor'])
    .where('application_id', 'in', ids)
    .where('outcome', '=', 'accepted')
    .where('released_at', 'is not', null)
    .execute();
  const budget = new Map(budgets.map((row) => [row.application_id, Number(row.total)]));
  const award = new Map(
    awards
      .filter((row) => row.amount_minor !== null)
      .map((row) => [row.application_id, Number(row.amount_minor)]),
  );

  return applications.map((application) => {
    const own = countries.filter((row) => row.application_id === application.id);
    const work = own.filter(({ role }) => role === 'work');
    const minor = budget.get(application.id) ?? award.get(application.id);
    return {
      applicationId: application.id,
      organisationId: application.organisation_id,
      roundName: application.title,
      countries: [...new Set((work.length > 0 ? work : own).map((row) => row.country_code))],
      asked: minor === undefined ? null : { minor, currency: application.currency },
    };
  });
}

/** Progress reports due before `today` and not yet in, on the organisations' applications, oldest first. */
export async function readOverdueReports(
  tx: Tx,
  organisationIds: readonly string[],
  today: string,
): Promise<readonly OverdueReport[]> {
  if (organisationIds.length === 0 || !(await grantsOn(tx))) return [];
  const rows = await db(tx)
    .selectFrom('grants.progress_report as p')
    .innerJoin('grants.application as a', 'a.id', 'p.application_id')
    .select((eb) => [
      'a.organisation_id',
      'p.application_id',
      'p.title',
      eb.cast<string>('p.due_on', 'text').as('due_on'),
    ])
    .where('a.organisation_id', 'in', [...new Set(organisationIds)])
    .where('p.state', 'in', ['due', 'returned'])
    .where((eb) => eb('p.due_on', '<', eb.cast<Date>(eb.val(today), 'date')))
    .orderBy('p.due_on')
    .orderBy('p.id')
    .limit(200)
    .execute();
  return rows.map((row) => ({
    organisationId: row.organisation_id,
    applicationId: row.application_id,
    title: row.title,
    dueOn: row.due_on,
  }));
}
