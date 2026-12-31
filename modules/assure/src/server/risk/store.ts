// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where the risk rules, incomes and ratings are kept (migration 0306), and
// the saved checks the queue lists. An organisation's figures from the
// registers come from its lookup snapshots (migration 0054).

import { partiesMergedInto, partyMergeSet } from '@pixel-scientists/party/server';

import type {
  ChecklistResponse,
  ChecklistVersion,
  Income,
  Rating,
  RiskSettings,
} from '../../contracts/index.ts';
import { assureDb, iso, type Tx } from '../checklists/context.ts';

export const DEFAULT_RULES: RiskSettings = {
  countryFlagAt: null,
  countryAction: '',
  countrySource: '',
  countries: [],
  sizePercent: null,
  sizeAction: '',
  reportsShown: true,
  checkValidMonths: null,
  checkWarningDays: 30,
  updatedAt: null,
};

type Grants = {
  'grants.application': { id: string; organisation_id: string; status: string };
};

const db = (tx: Tx) => assureDb(tx).$extendTables<Grants>();

/** The tenant's rules, or the defaults before it sets any. */
export async function readRules(tx: Tx): Promise<RiskSettings & { id: string | null }> {
  const row = await db(tx).selectFrom('assure.risk_setting').selectAll().executeTakeFirst();
  if (row === undefined) return { ...DEFAULT_RULES, id: null };
  const countries = await db(tx)
    .selectFrom('assure.country_risk')
    .select(['country_code', 'score'])
    .orderBy('country_code')
    .execute();
  return {
    id: row.id,
    countryFlagAt: row.country_threshold,
    countryAction: row.country_action,
    countrySource: row.country_source,
    countries: countries.map(({ country_code: countryCode, score }) => ({ countryCode, score })),
    sizePercent: row.size_percent,
    sizeAction: row.size_action,
    reportsShown: row.reports_shown,
    checkValidMonths: row.check_valid_months,
    checkWarningDays: row.check_warning_days,
    updatedAt: iso(row.updated_at),
  };
}

const day = (value: Date | string): string =>
  typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);

/**
 * Every income on record for the organisation and those merged into it: the
 * registers' and those entered, newest first.
 */
export async function readIncomes(tx: Tx, organisationId: string): Promise<Income[]> {
  const organisationIds = await partyMergeSet(tx, organisationId);
  const registry = await db(tx)
    .selectFrom('assure.lookup_snapshot')
    .select((eb) => [
      'income_minor',
      'income_currency',
      eb.cast<string>('accounts_period_end', 'text').as('period_end'),
      'fetched_at',
    ])
    .where('organisation_id', 'in', organisationIds)
    .where('income_minor', 'is not', null)
    .where('income_currency', 'is not', null)
    .where('accounts_period_end', 'is not', null)
    .orderBy('accounts_period_end', 'desc')
    .orderBy('fetched_at', 'desc')
    .limit(10)
    .execute();
  const entered = await db(tx)
    .selectFrom('assure.organisation_income')
    .select((eb) => [
      'income_minor',
      'currency',
      eb.cast<string>('year_end', 'text').as('year_end'),
      'source',
      'created_at',
    ])
    .where('organisation_id', 'in', organisationIds)
    .orderBy('year_end', 'desc')
    .orderBy('created_at', 'desc')
    .limit(20)
    .execute();
  const seen = new Set<string>();
  const fromRegistry: Income[] = [];
  for (const row of registry) {
    const key = row.period_end;
    if (seen.has(key)) continue;
    seen.add(key);
    fromRegistry.push({
      incomeMinor: Number(row.income_minor),
      currency: row.income_currency ?? '',
      yearEnd: day(row.period_end),
      source: 'registry',
      recordedAt: iso(row.fetched_at),
    });
  }
  return [
    ...fromRegistry,
    ...entered.map((row) => ({
      incomeMinor: Number(row.income_minor),
      currency: row.currency,
      yearEnd: row.year_end,
      source: row.source as Income['source'],
      recordedAt: iso(row.created_at),
    })),
  ].sort((a, b) =>
    a.yearEnd === b.yearEnd
      ? b.recordedAt.localeCompare(a.recordedAt)
      : b.yearEnd.localeCompare(a.yearEnd),
  );
}

/**
 * Every rating the organisation has had, newest first. Ratings given to an
 * organisation merged into it are among them: a merge moves no rating, and
 * loses none.
 */
export async function readRatings(tx: Tx, organisationId: string): Promise<Rating[]> {
  const rows = await db(tx)
    .selectFrom('assure.organisation_rating')
    .select(['id', 'rating', 'signals', 'created_at'])
    .where('organisation_id', 'in', await partyMergeSet(tx, organisationId))
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(100)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    rating: row.rating as Rating['rating'],
    signals: row.signals as Rating['signals'],
    ratedAt: iso(row.created_at),
  }));
}

/** The newest rating of each organisation named, counting those of organisations merged into it. */
export async function currentRatings(
  tx: Tx,
  organisationIds: readonly string[],
): Promise<Map<string, Rating['rating']>> {
  if (organisationIds.length === 0) return new Map();
  const merged = await partiesMergedInto(tx, organisationIds);
  const rows = await db(tx)
    .selectFrom('assure.organisation_rating')
    .select(['organisation_id', 'rating', 'created_at'])
    .distinctOn('organisation_id')
    .where('organisation_id', 'in', [
      ...new Set([...organisationIds, ...[...merged.values()].flat()]),
    ])
    .orderBy('organisation_id')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const newest = new Map(rows.map((row) => [row.organisation_id, row]));
  const current = new Map<string, Rating['rating']>();
  for (const id of new Set(organisationIds)) {
    const [last] = [id, ...(merged.get(id) ?? [])]
      .flatMap((one) => newest.get(one) ?? [])
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
    if (last !== undefined) current.set(id, last.rating as Rating['rating']);
  }
  return current;
}

/**
 * Every saved answer set to a checklist still in use, with its application's
 * organisation, or only those on one organisation's applications.
 */
export function savedChecks(tx: Tx, organisationId?: string) {
  let query = db(tx)
    .selectFrom('assure.checklist_response as r')
    .innerJoin('assure.checklist as c', 'c.id', 'r.checklist_id')
    .innerJoin('assure.checklist_version as v', (join) =>
      join.onRef('v.checklist_id', '=', 'c.id').onRef('v.version', '=', 'c.current_version'),
    )
    .innerJoin('grants.application as a', 'a.id', 'r.application_id')
    .select([
      'r.id',
      'r.application_id',
      'a.organisation_id',
      'r.checklist_id',
      'v.name',
      'r.updated_at',
      'r.completed_at',
    ])
    .where('c.archived_at', 'is', null)
    .where('a.status', '<>', 'draft');
  if (organisationId !== undefined) query = query.where('a.organisation_id', '=', organisationId);
  return query.orderBy('r.updated_at').orderBy('r.id').limit(10_000).execute();
}

/** The answers of these saved checks, with the questions they answer, by id. */
export async function savedAnswers(tx: Tx, responseIds: readonly string[]) {
  if (responseIds.length === 0) return new Map<string, SavedAnswers>();
  const rows = await db(tx)
    .selectFrom('assure.checklist_response as r')
    .innerJoin('assure.checklist_version as v', 'v.id', 'r.checklist_version_id')
    .select(['r.id', 'r.answers', 'v.items'])
    .where('r.id', 'in', [...responseIds])
    .execute();
  return new Map(
    rows.map((row) => [
      row.id,
      {
        answers: row.answers as SavedAnswers['answers'],
        items: row.items as SavedAnswers['items'],
      },
    ]),
  );
}

interface SavedAnswers {
  readonly answers: ChecklistResponse['answers'];
  readonly items: ChecklistVersion['items'];
}
