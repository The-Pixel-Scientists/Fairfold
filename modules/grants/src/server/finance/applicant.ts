// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The project budget an applicant gives with their application, where its
// round asks for one (migration 0192), matched with its contracts in
// apps/api/src/modules.ts. The applicant writes planned amounts only, and
// only while the application is a draft; the rows are the same budget lines
// staff read and change once it is submitted (handlers.ts). The application
// is found through lockOwn(), which names the applicant, so anyone else's is
// not there. Saving is not audited, as saving a draft's answers is not.

import { applicationCurrency } from '../currency.ts';
import type {
  ApplicantBudget,
  ApplicantBudgetInput,
  ApplicantCountries,
  BudgetRequest,
  SubmissionCountriesInput,
} from '../../contracts/index.ts';
import { countryMessages, financeMessages } from '../../contracts/index.ts';
import type {
  ApplicationArgs,
  ApplicationDependencies,
  ApplicationParams,
} from '../applications/context.ts';
import { lockOwn } from '../applications/lock.ts';
import { partUpdatedAt } from '../last-change.ts';
import type { Tx } from '../programme/tables.ts';
import { grantsDb } from '../programme/tables.ts';
import { countriesRequestOf, readCountries, replaceCountries } from './countries.ts';
import { financeDb } from './tables.ts';

/** Whether the round of an application asks its applicants for a budget. */
export async function budgetRequestOf(tx: Tx, roundId: string): Promise<BudgetRequest> {
  const round = await grantsDb(tx)
    .selectFrom('grants.round')
    .select('budget_request')
    .where('id', '=', roundId)
    .executeTakeFirst();
  return round?.budget_request ?? 'none';
}

/** How many lines an application's budget has. */
export async function budgetLineCount(tx: Tx, applicationId: string): Promise<number> {
  const { lines } = await financeDb(tx)
    .selectFrom('grants.budget_line')
    .select((eb) => eb.fn.countAll<string>().as('lines'))
    .where('application_id', '=', applicationId)
    .executeTakeFirstOrThrow();
  return Number(lines);
}

export function applicantBudgetHandlers(deps: ApplicationDependencies) {
  async function read(
    tx: Tx,
    application: { id: string; roundId: string; status: string },
  ): Promise<ApplicantBudget> {
    const request = await budgetRequestOf(tx, application.roundId);
    const rows = await financeDb(tx)
      .selectFrom('grants.budget_line')
      .select(['category', 'year', 'quarter', 'planned_minor'])
      .where('application_id', '=', application.id)
      .orderBy('position')
      .execute();
    const lines = rows.map((row) => ({
      category: row.category,
      year: row.year,
      quarter: row.quarter,
      plannedMinor: Number(row.planned_minor),
    }));
    return {
      request,
      canChange: request !== 'none' && application.status === 'draft',
      currency: await applicationCurrency(tx, application.id),
      lines,
      totalMinor: lines.reduce((total, line) => total + line.plannedMinor, 0),
      updatedAt: await partUpdatedAt(tx, 'budget', application.id),
    };
  }

  async function getApplicantBudget({
    tx,
    context,
    input,
  }: ApplicationArgs<ApplicationParams>): Promise<ApplicantBudget> {
    const { applicationId } = input.params;
    return read(tx, await lockOwn(tx, deps, context.session.userId, applicationId, false));
  }

  async function setApplicantBudget({
    tx,
    context,
    input,
  }: ApplicationArgs<
    ApplicationParams & { body: ApplicantBudgetInput }
  >): Promise<ApplicantBudget> {
    const { applicationId } = input.params;
    const application = await lockOwn(tx, deps, context.session.userId, applicationId);
    if (application.status !== 'draft') throw deps.refuse(409, financeMessages.budgetFixed);
    if ((await budgetRequestOf(tx, application.roundId)) === 'none') {
      throw deps.refuse(409, financeMessages.budgetNotAsked);
    }
    const db = financeDb(tx);
    await db.deleteFrom('grants.budget_line').where('application_id', '=', applicationId).execute();
    const { lines } = input.body;
    if (lines.length > 0) {
      await db
        .insertInto('grants.budget_line')
        .values((eb) =>
          lines.map((line, index) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            application_id: applicationId,
            category: line.category,
            year: line.year,
            quarter: line.quarter,
            planned_minor: line.plannedMinor,
            contracted_minor: null,
            actual_minor: null,
            position: index + 1,
            created_by: context.membership.id,
          })),
        )
        .execute();
    }
    return read(tx, application);
  }

  return { getApplicantBudget, setApplicantBudget };
}

/**
 * The countries an applicant gives, where the round asks (migration 0197):
 * where the work happens and whose people benefit, while the application is
 * a draft. Not audited, as saving a draft's answers is not.
 */
export function applicantCountriesHandlers(deps: ApplicationDependencies) {
  async function read(
    tx: Tx,
    application: { id: string; roundId: string; status: string },
  ): Promise<ApplicantCountries> {
    const request = await countriesRequestOf(tx, application.roundId);
    return {
      request,
      canChange: request !== 'none' && application.status === 'draft',
      ...(await readCountries(tx, application.id)),
      updatedAt: await partUpdatedAt(tx, 'countries', application.id),
    };
  }

  async function getApplicantCountries({
    tx,
    context,
    input,
  }: ApplicationArgs<ApplicationParams>): Promise<ApplicantCountries> {
    const { applicationId } = input.params;
    return read(tx, await lockOwn(tx, deps, context.session.userId, applicationId, false));
  }

  async function setApplicantCountries({
    tx,
    context,
    input,
  }: ApplicationArgs<
    ApplicationParams & { body: SubmissionCountriesInput }
  >): Promise<ApplicantCountries> {
    const { applicationId } = input.params;
    const application = await lockOwn(tx, deps, context.session.userId, applicationId);
    if (application.status !== 'draft') throw deps.refuse(409, countryMessages.fixed);
    if ((await countriesRequestOf(tx, application.roundId)) === 'none') {
      throw deps.refuse(409, countryMessages.notAsked);
    }
    await replaceCountries(tx, applicationId, input.body, context.membership.id);
    return read(tx, application);
  }

  return { getApplicantCountries, setApplicantCountries };
}
