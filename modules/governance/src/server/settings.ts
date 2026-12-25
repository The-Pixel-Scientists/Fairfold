// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The registers' words, categories and rules (migration 0417). A tenant that
// has set nothing reads the defaults, and its first change writes the row.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { registerDefaults } from '../contracts/index.ts';
import type {
  RegisterChoices,
  RegisterSettingsInput,
  ReviewConflictRule,
  SavedRegisterSettings,
} from '../contracts/index.ts';
import {
  changesBetween,
  governanceDb,
  iso,
  type Args,
  type GovernanceDependencies,
  type Tx,
} from './context.ts';
import { UNNAMED } from './names.ts';

const columns = [
  'id',
  'likelihood_words',
  'impact_words',
  'severity_words',
  'medium_from',
  'high_from',
  'risk_categories',
  'policy_categories',
  'incident_kinds',
  'risk_review_months',
  'policy_review_months',
  'interests_months',
  'review_conflict_rule',
  'updated_at',
] as const;

const storedSettings = (tx: Tx) =>
  governanceDb(tx).selectFrom('governance.register_setting').select(columns);

type Stored = Awaited<ReturnType<ReturnType<typeof storedSettings>['executeTakeFirstOrThrow']>>;

const toSettings = (row: Stored): SavedRegisterSettings => ({
  likelihoodWords: row.likelihood_words,
  impactWords: row.impact_words,
  severityWords: row.severity_words,
  mediumFrom: row.medium_from,
  highFrom: row.high_from,
  riskCategories: row.risk_categories,
  policyCategories: row.policy_categories,
  incidentKinds: row.incident_kinds,
  riskReviewMonths: row.risk_review_months,
  policyReviewMonths: row.policy_review_months,
  interestsMonths: row.interests_months,
  reviewConflictRule: row.review_conflict_rule as ReviewConflictRule,
  updatedAt: iso(row.updated_at),
});

export async function readSettings(tx: Tx): Promise<SavedRegisterSettings> {
  const row = await storedSettings(tx).executeTakeFirst();
  return row === undefined ? { ...registerDefaults, updatedAt: null } : toSettings(row);
}

const written = (input: RegisterSettingsInput) => ({
  likelihood_words: input.likelihoodWords,
  impact_words: input.impactWords,
  severity_words: input.severityWords,
  medium_from: input.mediumFrom,
  high_from: input.highFrom,
  risk_categories: input.riskCategories,
  policy_categories: input.policyCategories,
  incident_kinds: input.incidentKinds,
  risk_review_months: input.riskReviewMonths,
  policy_review_months: input.policyReviewMonths,
  interests_months: input.interestsMonths,
  review_conflict_rule: input.reviewConflictRule,
});

/** A list of words compares as its text. */
const comparable = (values: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.join('\n') : value,
    ]),
  );

const LISTS = [
  'likelihood_words',
  'impact_words',
  'severity_words',
  'risk_categories',
  'policy_categories',
  'incident_kinds',
] as const;

export function choiceHandlers(deps: GovernanceDependencies) {
  const listChoices =
    (withRisks: boolean) =>
    async ({ tx }: Args<unknown>): Promise<RegisterChoices> => {
      const db = governanceDb(tx);
      const [members, boards, risks] = await Promise.all([
        deps.members(tx),
        db
          .selectFrom('governance.board')
          .select(['id', 'name'])
          .where('archived_at', 'is', null)
          .orderBy('name')
          .orderBy('id')
          .execute(),
        withRisks
          ? db
              .selectFrom('governance.risk')
              .select(['id', 'title as name'])
              .where('closed_on', 'is', null)
              .orderBy('title')
              .orderBy('id')
              .execute()
          : [],
      ]);
      const people = members
        .map(({ id, name }) => ({ id, name: name ?? UNNAMED }))
        .sort((a, b) => a.name.localeCompare(b.name, LANGUAGE));
      return { people, boards, risks };
    };
  return {
    listRiskChoices: listChoices(false),
    listPolicyChoices: listChoices(false),
    listIncidentChoices: listChoices(true),
  };
}

export function settingsHandlers() {
  const getRegisterSettings = ({ tx }: Args<unknown>): Promise<SavedRegisterSettings> =>
    readSettings(tx);

  async function setRegisterSettings({
    tx,
    context,
    input,
  }: Args<{ body: RegisterSettingsInput }>): Promise<SavedRegisterSettings> {
    const values = written(input.body);
    const db = governanceDb(tx);
    const found = await storedSettings(tx).forUpdate().executeTakeFirst();
    const changes = changesBetween(
      'governance.register_setting',
      comparable(found === undefined ? written(registerDefaults) : { ...found }),
      comparable(values),
      LISTS,
    );
    if (Object.keys(changes).length === 0) return readSettings(tx);
    const by = { ...values, updated_by: context.membership.id };
    const { id } = await db
      .insertInto('governance.register_setting')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...by }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(by))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'governance.register_setting.changed',
      entityId: id,
      changes,
    });
    return readSettings(tx);
  }

  return { getRegisterSettings, setRegisterSettings };
}
