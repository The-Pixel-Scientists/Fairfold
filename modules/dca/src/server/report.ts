// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The report on charitable activities for a financial year: the charity's
// own work beside the grants it made, by the activity each belongs to. The
// projects are this tool's own and the awards come from the grant tool.
// Every figure is in the organisation's own currency. Money in another is
// named beside the report and never added in, because the accounts settle
// what it was worth.

import { currencyOf } from '@pixel-scientists/domain/platform';

import {
  dcaRefusals,
  financialYearOf,
  reportFigures,
  sharedBases,
  sumFigures,
  yearBefore,
  type ActivityReport,
  type FinancialYear,
  type ReportAmount,
  type ReportFigures,
  type SharedBasis,
  type SharedCostChange,
  type SharedCostInput,
} from '../contracts/index.ts';
import {
  changesBetween,
  dcaDb,
  iso,
  refusing,
  type Args,
  type AwardFacts,
  type DcaDependencies,
  type Tx,
} from './context.ts';
import { isSupport, wordOf } from './settings.ts';
import { readWork, type ProjectFacts, type Work } from './work.ts';

export interface SharedParams {
  readonly params: { readonly sharedCostId: string };
}

const isBasis = (value: string): value is SharedBasis =>
  (sharedBases as readonly string[]).includes(value);

const within = (year: FinancialYear, day: string): boolean =>
  day >= year.startsOn && day <= year.endsOn;

/** One amount of the year, with the project or programme it came from. */
interface Found extends ReportAmount {
  readonly currency: string;
  readonly from: string;
}

/** What a project had spent in a year, or owed by today for a payment not made. */
function workIn(work: Work, project: ProjectFacts, year: FinancialYear): Found[] {
  return project.flows.flatMap((flow) => {
    if (flow.on === null || !within(year, flow.on)) return [];
    if (flow.state === 'promised' && flow.on > work.today) return [];
    return [
      {
        activity: project.activityKey,
        part: isSupport(work.settings, flow.category) ? ('support' as const) : ('direct' as const),
        amountMinor: flow.amountMinor,
        currency: project.currency,
        from: project.id,
      },
    ];
  });
}

const nothing: ReportFigures = {
  directMinor: 0,
  institutionsMinor: 0,
  individualsMinor: 0,
  supportMinor: 0,
  totalMinor: 0,
};

const add = (rows: readonly { readonly amountMinor: number }[]) =>
  rows.reduce((sum, row) => sum + row.amountMinor, 0);

export function reportHandlers(deps: DcaDependencies) {
  const refused = refusing(deps, dcaRefusals);

  const tenantOf = (tx: Tx) =>
    dcaDb(tx)
      .selectFrom('app.tenant')
      .select(['base_currency', 'fiscal_year_start_month'])
      .executeTakeFirstOrThrow();

  async function sharedCosts(tx: Tx) {
    const rows = await dcaDb(tx)
      .selectFrom('dca.shared_cost')
      .select((eb) => [
        'id',
        'name',
        eb.cast<string>('year_starts_on', 'text').as('year_starts_on'),
        'amount_minor',
        'currency',
        'basis',
        'updated_at',
      ])
      .orderBy('name')
      .orderBy('id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      on: row.year_starts_on,
      amountMinor: Number(row.amount_minor),
      currency: row.currency,
      basis: isBasis(row.basis) ? row.basis : ('all' as const),
      updatedAt: iso(row.updated_at),
    }));
  }

  /** The report for the year `day` falls in, or the one today does. */
  async function report(tx: Tx, day?: string): Promise<ActivityReport> {
    const work = await readWork(deps, tx);
    const { settings, today } = work;
    const tenant = await tenantOf(tx);
    const base = currencyOf(tenant.base_currency);
    const yearOf = (on: string) => financialYearOf(on, tenant.fiscal_year_start_month);
    const year = yearOf(day ?? today);
    const before = yearBefore(year);
    const awards = await deps.awards(tx);
    const shared = await sharedCosts(tx);
    const projects = [...work.projects.values()];
    const placed = new Map(
      settings.programmeActivities.map(({ programmeId, activityKey }) => [
        programmeId,
        activityKey,
      ]),
    );
    const granted = (award: AwardFacts): Found => ({
      activity: placed.get(award.programmeId) ?? null,
      part: award.individual ? 'individuals' : 'institutions',
      amountMinor: award.amountMinor,
      currency: award.currency,
      from: award.programmeId,
    });
    const amountsOf = (of: FinancialYear) => ({
      direct: projects.flatMap((project) => workIn(work, project, of)),
      grants: awards.filter((award) => within(of, award.awardedOn)).map(granted),
      shared: shared.filter((cost) => cost.currency === base && within(of, cost.on)),
    });
    const [now, then] = [amountsOf(year), amountsOf(before)];
    const figuresOf = (found: ReturnType<typeof amountsOf>) =>
      reportFigures(
        [...found.direct, ...found.grants].filter((row) => row.currency === base),
        found.shared,
      );
    const [current, last] = [figuresOf(now), figuresOf(then)];
    const seen = new Set([...current.activities.keys(), ...last.activities.keys()]);
    const listed = settings.words.activities
      .filter((entry) => !entry.archived || seen.has(entry.key))
      .map((entry) => entry.key);
    const keys: (string | null)[] = [
      ...listed,
      ...[...seen].filter((key) => key !== null && !listed.includes(key)),
      ...(seen.has(null) ? [null] : []),
    ];
    const entries = new Map(settings.words.activities.map((entry) => [entry.key, entry]));
    const count = (rows: readonly Found[], activity: string | null) =>
      rows.filter((row) => row.activity === activity && row.currency === base);
    const activities = keys.map((key) => ({
      key,
      label:
        key === null ? 'No charitable activity yet' : wordOf(settings, 'activities', key).label,
      description: key === null ? '' : (entries.get(key)?.description ?? ''),
      now: current.activities.get(key) ?? nothing,
      before: last.activities.get(key) ?? nothing,
      grants: count(now.grants, key).length,
      projects: new Set(count(now.direct, key).map((row) => row.from)).size,
    }));
    const others = [...now.direct, ...now.grants].filter((row) => row.currency !== base);
    const helped = await dcaDb(tx)
      .selectFrom('dca.support')
      .select((eb) => [
        eb.fn.countAll<string>().as('times'),
        eb.fn.count<string>('grantee_party_id').distinct().as('grantees'),
        eb.fn.coalesce(eb.fn.sum<string>('minutes'), eb.val('0')).as('minutes'),
      ])
      .where('given_on', '>=', year.startsOn)
      .where('given_on', '<=', year.endsOn)
      .executeTakeFirstOrThrow();
    const dated = [
      today,
      year.startsOn,
      ...awards.map((award) => award.awardedOn),
      ...shared.map((cost) => cost.on),
      ...projects.flatMap((project) =>
        project.flows.flatMap((flow) =>
          flow.on === null || (flow.state === 'promised' && flow.on > today) ? [] : [flow.on],
        ),
      ),
    ];
    const years = new Map(dated.map((on) => [yearOf(on).startsOn, yearOf(on)]));
    const unplaced = (rows: readonly Found[]) =>
      new Set(rows.filter((row) => row.activity === null).map((row) => row.from)).size;
    return {
      year,
      before,
      years: [...years.values()].toSorted((a, b) => b.startsOn.localeCompare(a.startsOn)),
      currency: base,
      activities,
      totals: {
        now: sumFigures(activities.map((row) => row.now)),
        before: sumFigures(activities.map((row) => row.before)),
      },
      shared: now.shared.map(({ id, name, amountMinor, basis, updatedAt }) => ({
        id,
        name,
        amountMinor,
        basis,
        updatedAt,
      })),
      unsharedMinor: current.unsharedMinor,
      leftOut: [...new Set(others.map((row) => row.currency))].toSorted().map((code) => ({
        currency: currencyOf(code),
        directMinor: add(now.direct.filter((row) => row.currency === code)),
        grantsMinor: add(now.grants.filter((row) => row.currency === code)),
      })),
      support: {
        times: Number(helped.times),
        grantees: Number(helped.grantees),
        minutes: Number(helped.minutes),
      },
      unplaced: { projects: unplaced(now.direct), programmes: unplaced(now.grants) },
    };
  }

  const getActivityReport = ({ tx, input }: Args<{ query: { year?: string | undefined } }>) =>
    report(tx, input.query.year);

  async function addSharedCost({
    tx,
    context,
    input: { body },
  }: Args<{ body: SharedCostInput }>): Promise<ActivityReport> {
    const tenant = await tenantOf(tx);
    const { startsOn } = financialYearOf(body.year, tenant.fiscal_year_start_month);
    const values = {
      name: body.name,
      year_starts_on: startsOn,
      amount_minor: body.amountMinor,
      currency: tenant.base_currency,
      basis: body.basis,
    };
    const { id } = await refused(() =>
      dcaDb(tx)
        .insertInto('dca.shared_cost')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...values,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'dca.shared_cost.added',
      entityId: id,
      changes: changesBetween('dca.shared_cost', {}, values),
    });
    return report(tx, startsOn);
  }

  async function locked(tx: Tx, sharedCostId: string) {
    const row = await dcaDb(tx)
      .selectFrom('dca.shared_cost')
      .select((eb) => [
        'name',
        eb.cast<string>('year_starts_on', 'text').as('year_starts_on'),
        'amount_minor',
        'basis',
      ])
      .where('id', '=', sharedCostId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return { ...row, amount_minor: Number(row.amount_minor) };
  }

  async function updateSharedCost({
    tx,
    context,
    input: { params, body },
  }: Args<SharedParams & { body: SharedCostChange }>): Promise<ActivityReport> {
    const { sharedCostId } = params;
    const before = await locked(tx, sharedCostId);
    const values = { name: body.name, amount_minor: body.amountMinor, basis: body.basis };
    const changes = changesBetween('dca.shared_cost', before, values);
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        dcaDb(tx)
          .updateTable('dca.shared_cost')
          .set({ ...values, updated_by: context.membership.id })
          .where('id', '=', sharedCostId)
          .execute(),
      );
      await context.audit.record({
        action: 'dca.shared_cost.changed',
        entityId: sharedCostId,
        changes,
      });
    }
    return report(tx, before.year_starts_on);
  }

  async function removeSharedCost({
    tx,
    context,
    input,
  }: Args<SharedParams>): Promise<ActivityReport> {
    const { sharedCostId } = input.params;
    const before = await locked(tx, sharedCostId);
    await context.audit.record({
      action: 'dca.shared_cost.removed',
      entityId: sharedCostId,
      changes: {
        'dca.shared_cost.name': { before: before.name },
        'dca.shared_cost.amount_minor': { before: before.amount_minor },
      },
    });
    await dcaDb(tx).deleteFrom('dca.shared_cost').where('id', '=', sharedCostId).execute();
    return report(tx, before.year_starts_on);
  }

  return {
    getActivityReport,
    addSharedCost,
    updateSharedCost,
    removeSharedCost,
    /** For the platform: what a repeated request to add the same cost answers with. */
    readActivityReport: report,
  };
}
