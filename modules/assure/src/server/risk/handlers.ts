// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risk routes' handlers (issues 203 and 186): the funder's rules, an
// application's and an organisation's signals, incomes, ratings and the
// check queue. Signals are worked out on read (./signals.ts). Grants' facts
// come through the readers the API passes in (ADR 0016), so assure never
// imports grants. Ratings and incomes are audited by id and code, never a
// figure; the rules by the values that changed, which are configuration.

import { idSchema } from '@pixel-scientists/domain';
import { organisationSummaries } from '@pixel-scientists/party/server';

import {
  answerConcerns,
  checkQuerySchema,
  incomeInputSchema,
  assureMessages,
  MAX_QUEUE,
  ratingInputSchema,
  riskSettingsInputSchema,
  signalKinds,
  suggestedRating,
  type CheckQueue,
  type OrganisationRisk,
  type RiskSettings,
} from '../../contracts/index.ts';
import {
  assureDb,
  isMissingReference,
  isRefusedByRule,
  type Args,
  type ChecklistDependencies,
  type Tx,
} from '../checklists/context.ts';
import { matchCounts } from '../screening/store.ts';
import {
  applicationSignals,
  checkStatus,
  latestIncome,
  raisedKinds,
  reportsSignal,
  screeningSignal,
  type ApplicationFacts,
  type Report,
} from './signals.ts';
import {
  currentRatings,
  readIncomes,
  readRatings,
  readRules,
  savedAnswers,
  savedChecks,
} from './store.ts';

/** What grants tells the risk signals, through its server (ADR 0016). */
export interface RiskDependencies extends ChecklistDependencies {
  readonly readFacts: (
    tx: Tx,
    filter: { readonly applicationIds: readonly string[] } | { readonly organisationId: string },
  ) => Promise<readonly ApplicationFacts[]>;
  readonly readOverdue: (
    tx: Tx,
    organisationIds: readonly string[],
    today: string,
  ) => Promise<readonly Report[]>;
  /** Today's date, `YYYY-MM-DD`; given so tests can fix it. */
  readonly today?: () => string;
}

const CHECK_RULES = 'Check the rules and try again.';
const ERASED = 'This organisation has been erased, so nothing more can be recorded about it.';

export function riskHandlers(deps: RiskDependencies) {
  const today = deps.today ?? (() => new Date().toISOString().slice(0, 10));
  const idOrNotFound = (value: unknown): string => {
    const parsed = idSchema.safeParse(value);
    if (!parsed.success) throw deps.notFound();
    return parsed.data;
  };

  async function guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isMissingReference(error)) throw deps.notFound();
      if (isRefusedByRule(error)) throw deps.refuse(409, ERASED);
      throw error;
    }
  }

  const settingsOf = (rules: Awaited<ReturnType<typeof readRules>>): RiskSettings => ({
    countryFlagAt: rules.countryFlagAt,
    countryAction: rules.countryAction,
    countrySource: rules.countrySource,
    countries: rules.countries,
    sizePercent: rules.sizePercent,
    sizeAction: rules.sizeAction,
    reportsShown: rules.reportsShown,
    checkValidMonths: rules.checkValidMonths,
    checkWarningDays: rules.checkWarningDays,
    updatedAt: rules.updatedAt,
  });

  async function getRiskSettings({ tx }: Args<unknown>) {
    return settingsOf(await readRules(tx));
  }

  async function setRiskSettings({ tx, context, input }: Args<{ body: unknown }>) {
    const parsed = riskSettingsInputSchema.safeParse(input.body);
    if (!parsed.success) throw deps.refuse(400, CHECK_RULES);
    const body = parsed.data;
    const before = await readRules(tx);
    const db = assureDb(tx);
    const actor = context.membership.id;
    const values = {
      country_threshold: body.countryFlagAt,
      country_action: body.countryAction,
      country_source: body.countrySource,
      size_percent: body.sizePercent,
      size_action: body.sizeAction,
      reports_shown: body.reportsShown,
      check_valid_months: body.checkValidMonths,
      check_warning_days: body.checkWarningDays,
      updated_by: actor,
    };
    const id =
      before.id === null
        ? (
            await db
              .insertInto('assure.risk_setting')
              .values((eb) => ({
                tenant_id: eb.fn<string>('app.current_tenant_id', []),
                ...values,
              }))
              .returning('id')
              .executeTakeFirstOrThrow()
          ).id
        : (await db
            .updateTable('assure.risk_setting')
            .set(values)
            .where('id', '=', before.id)
            .execute(),
          before.id);
    await db.deleteFrom('assure.country_risk').execute();
    if (body.countries.length > 0) {
      await db
        .insertInto('assure.country_risk')
        .values((eb) =>
          body.countries.map(({ countryCode, score }) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            country_code: countryCode,
            score,
            created_by: actor,
          })),
        )
        .execute();
    }
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    const compare = (column: string, was: unknown, now: unknown) => {
      if (was !== now) changes[`assure.risk_setting.${column}`] = { before: was, after: now };
    };
    compare('country_threshold', before.countryFlagAt, body.countryFlagAt);
    compare('size_percent', before.sizePercent, body.sizePercent);
    compare('reports_shown', before.reportsShown, body.reportsShown);
    compare('check_valid_months', before.checkValidMonths, body.checkValidMonths);
    compare('check_warning_days', before.checkWarningDays, body.checkWarningDays);
    await context.audit.record({
      action: 'assure.risk_settings.changed',
      entityId: id,
      changes,
    });
    return settingsOf(await readRules(tx));
  }

  async function getApplicationRisk({ tx, input }: Args<{ params: { applicationId: string } }>) {
    const applicationId = idOrNotFound(input.params.applicationId);
    const applicant = await deps.readApplicant(tx, applicationId);
    if (applicant === null) throw deps.notFound();
    const rules = await readRules(tx);
    const [facts] = await deps.readFacts(tx, { applicationIds: [applicationId] });
    // An individual's application has no organisation: no income, reports or rating to read (#209).
    const organisationId = applicant.organisationId;
    const income =
      organisationId === null ? null : latestIncome(await readIncomes(tx, organisationId));
    const overdue =
      rules.reportsShown && organisationId !== null
        ? await deps.readOverdue(tx, [organisationId], today())
        : [];
    const { confirmed } = await matchCounts(tx, organisationId ?? applicant.applicantPersonId);
    const signals = [
      ...screeningSignal(confirmed),
      ...applicationSignals(
        rules,
        facts ?? {
          applicationId,
          organisationId,
          roundName: '',
          countries: [],
          asked: null,
        },
        income,
      ),
      ...reportsSignal(rules, overdue, applicationId),
    ];
    const [rating] = organisationId === null ? [] : await readRatings(tx, organisationId);
    const [organisation] =
      organisationId === null ? [] : await organisationSummaries(tx, [organisationId]);
    return {
      applicationId,
      organisationId,
      organisationName: organisation?.name ?? null,
      roundName: facts?.roundName ?? '',
      signals,
      rating: rating ?? null,
      suggested: suggestedRating(raisedKinds(signals)),
    };
  }

  async function organisationRisk(tx: Tx, organisationId: string): Promise<OrganisationRisk> {
    const [organisation] = await organisationSummaries(tx, [organisationId]);
    if (organisation === undefined) throw deps.notFound();
    const rules = await readRules(tx);
    const incomes = await readIncomes(tx, organisationId);
    const income = latestIncome(incomes);
    const facts = await deps.readFacts(tx, { organisationId });
    const overdue = rules.reportsShown ? await deps.readOverdue(tx, [organisationId], today()) : [];
    const { confirmed } = await matchCounts(tx, organisationId);
    const signals = [...screeningSignal(confirmed), ...reportsSignal(rules, overdue)];
    const applications = facts
      .map((fact) => ({
        applicationId: fact.applicationId,
        roundName: fact.roundName,
        raised: raisedKinds(applicationSignals(rules, fact, income)),
      }))
      .filter(({ raised }) => raised.length > 0);
    const kinds = new Set([
      ...raisedKinds(signals),
      ...applications.flatMap(({ raised }) => raised),
    ]);
    const history = await readRatings(tx, organisationId);
    return {
      organisationId,
      organisationName: organisation.name,
      signals,
      applications,
      incomes,
      rating: history[0] ?? null,
      history,
      suggested: suggestedRating([...kinds]),
    };
  }

  async function getOrganisationRisk({ tx, input }: Args<{ params: { organisationId: string } }>) {
    return organisationRisk(tx, idOrNotFound(input.params.organisationId));
  }

  /** A replay of an income or a rating: the organisation's risk as it reads now. */
  const replayOrganisationRisk = ({ tx, organisationId }: { tx: Tx; organisationId: string }) =>
    organisationRisk(tx, idOrNotFound(organisationId));

  async function addOrganisationIncome({
    tx,
    context,
    input,
  }: Args<{ params: { organisationId: string }; body: unknown }>) {
    const organisationId = idOrNotFound(input.params.organisationId);
    const parsed = incomeInputSchema.safeParse(input.body);
    if (!parsed.success) throw deps.refuse(400, 'Check the income and try again.');
    const [organisation] = await organisationSummaries(tx, [organisationId]);
    if (organisation === undefined) throw deps.notFound();
    const body = parsed.data;
    if (body.source === 'annual_accounts' && body.yearEnd > today()) {
      throw deps.refuse(400, assureMessages.yearNotOver, [
        { field: 'body.yearEnd', message: assureMessages.yearNotOver },
      ]);
    }
    const { id } = await guarded(() =>
      assureDb(tx)
        .insertInto('assure.organisation_income')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          organisation_id: organisationId,
          income_minor: String(body.incomeMinor),
          currency: body.currency,
          year_end: body.yearEnd,
          source: body.source,
          entered_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'assure.organisation.income_entered',
      entityId: id,
      subjectPartyId: organisationId,
      changes: { 'assure.organisation_income.source': { after: body.source } },
    });
    return organisationRisk(tx, organisationId);
  }

  async function rateOrganisation({
    tx,
    context,
    input,
  }: Args<{ params: { organisationId: string }; body: unknown }>) {
    const organisationId = idOrNotFound(input.params.organisationId);
    const parsed = ratingInputSchema.safeParse(input.body);
    if (!parsed.success) throw deps.refuse(400, 'Choose a rating: low, medium or high.');
    const risk = await organisationRisk(tx, organisationId);
    const raised = new Set([
      ...raisedKinds(risk.signals),
      ...risk.applications.flatMap(({ raised: kinds }) => kinds),
    ]);
    const signals = signalKinds.filter((kind) => raised.has(kind));
    const { id } = await guarded(() =>
      assureDb(tx)
        .insertInto('assure.organisation_rating')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          organisation_id: organisationId,
          rating: parsed.data.rating,
          signals,
          rated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'assure.organisation.rated',
      entityId: id,
      subjectPartyId: organisationId,
      changes: {
        'assure.organisation_rating.rating': {
          before: risk.rating?.rating ?? null,
          after: parsed.data.rating,
        },
      },
    });
    return organisationRisk(tx, organisationId);
  }

  async function listChecks({ tx, input }: Args<{ query: unknown }>): Promise<CheckQueue> {
    const query = checkQuerySchema.safeParse(input.query);
    if (!query.success) throw deps.refuse(400, 'Check the filters and try again.');
    const rules = await readRules(tx);
    const now = today();
    const rows = (await savedChecks(tx, query.data.organisationId)).map((row) => {
      const completedAt = row.completed_at === null ? null : row.completed_at.toISOString();
      return { row, completedAt, ...checkStatus(completedAt, rules, now) };
    });
    const counts = { in_progress: 0, complete: 0, expiring: 0, expired: 0 };
    for (const { status } of rows) counts[status] += 1;
    const wanted = query.data.status;
    const matching = rows
      .filter(({ status }) => wanted === undefined || status === wanted)
      .sort((a, b) =>
        a.expiresOn !== null && b.expiresOn !== null
          ? a.expiresOn.localeCompare(b.expiresOn)
          : a.row.updated_at.getTime() - b.row.updated_at.getTime(),
      );
    const page = matching.slice(0, MAX_QUEUE);
    const organisationIds = page.map(({ row }) => row.organisation_id);
    const names = new Map(
      (await organisationSummaries(tx, [...new Set(organisationIds)])).map(({ id, name }) => [
        id,
        name,
      ]),
    );
    const ratings = await currentRatings(tx, organisationIds);
    const answers = await savedAnswers(
      tx,
      page.map(({ row }) => row.id),
    );
    return {
      checks: page.map(({ row, completedAt, status, expiresOn }) => ({
        applicationId: row.application_id,
        organisationId: row.organisation_id,
        organisationName: names.get(row.organisation_id) ?? 'Organisation with no name on record',
        checklistId: row.checklist_id,
        checklistName: row.name,
        status,
        savedAt: row.updated_at.toISOString(),
        completedAt,
        concerns: answerConcerns(
          answers.get(row.id)?.items ?? [],
          answers.get(row.id)?.answers ?? {},
          now,
        ),
        expiresOn,
        rating: ratings.get(row.organisation_id) ?? null,
      })),
      counts,
      truncated: matching.length > page.length,
    };
  }

  return {
    getRiskSettings,
    setRiskSettings,
    getApplicationRisk,
    getOrganisationRisk,
    replayOrganisationRisk,
    addOrganisationIncome,
    rateOrganisation,
    listChecks,
  };
}
