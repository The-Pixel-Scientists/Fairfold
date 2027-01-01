// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How long each kind of data is kept (ADR 0003, rule 5). A tenant with no
// row keeps the policy's default, which is the platform minimum unless the
// classification map says longer. A change writes the setting, a
// configuration version and `platform.retention_policy.changed` in one
// transaction. It takes effect at the next nightly sweep, and a changed audit
// period applies only to events written afterwards. This file never deletes:
// the nightly job does, through the database's approved functions.

import type { ConfigDiff } from '@pixel-scientists/domain/platform/settings';
import {
  retentionDaysProblem,
  type RetentionPolicy,
  type changeRetentionPolicy,
  type listRetentionPolicies,
} from '@pixel-scientists/domain/platform/retention';

import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import type { Handler } from '../../routes/register.ts';
import { AS_SHIPPED, type LastChange } from '../../routes/stale.ts';
import { offeredPolicies, type PolicyPeriod } from './policies.ts';

type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type RetentionTables = {
  'app.retention_policy': {
    tenant_id: string;
    id: Generated<string>;
    policy: string;
    days: number;
    created_by: string;
    updated_by: string;
    /** The database sets it. */
    updated_at: Generated<Date>;
  };
};

const tables = (tx: TenantTransaction) => tx.$extendTables<RetentionTables>();

const view = (
  policyId: string,
  { minimumDays, defaultDays }: PolicyPeriod,
  set: { readonly days: number; readonly updated_at: Date } | undefined,
): RetentionPolicy => ({
  policyId,
  labelKey: policyId,
  days: set?.days ?? defaultDays,
  minimumDays,
  defaultDays,
  changed: set !== undefined,
  updatedAt: (set?.updated_at ?? AS_SHIPPED).toISOString(),
});

async function readPolicies(tx: TenantTransaction) {
  const rows = await tables(tx)
    .selectFrom('app.retention_policy')
    .select(['policy', 'days', 'updated_at'])
    .execute();
  const set = new Map(rows.map((row) => [row.policy, row]));
  return [...offeredPolicies].map(([id, period]) => view(id, period, set.get(id)));
}

export const listRetentionPoliciesHandler: Handler<typeof listRetentionPolicies> = async ({
  tx,
}) => ({ policies: await readPolicies(tx) });

/** The one policy the query names. */
export const retentionPolicyChange: { lastChange: LastChange } = {
  lastChange: async (tx, _params, _body, { query }) => {
    const row = await tables(tx)
      .selectFrom('app.retention_policy')
      .select('updated_at')
      .where('policy', '=', (query as { readonly policyId: string } | undefined)?.policyId ?? '')
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? AS_SHIPPED;
  },
};

export const changeRetentionPolicyHandler: Handler<typeof changeRetentionPolicy> = async ({
  tx,
  context,
  input,
}) => {
  const { policyId } = input.query;
  const { days } = input.body;
  const period = offeredPolicies.get(policyId);
  if (period === undefined) throw new ApiError(404, undefined, { reason: 'not_found' });
  if (days < period.minimumDays) {
    throw new ApiError(400, 'Check the retention period and try again.', {
      errors: [retentionDaysProblem(period.minimumDays)],
      reason: 'refused',
    });
  }

  const db = tables(tx);
  const current = await db
    .selectFrom('app.retention_policy')
    .select(['days', 'updated_at'])
    .where('policy', '=', policyId)
    .forUpdate()
    .executeTakeFirst();
  const before = current?.days ?? period.defaultDays;
  if (before === days) return view(policyId, period, current);

  const by = context.membership.id;
  const saved = await db
    .insertInto('app.retention_policy')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      policy: policyId,
      days,
      created_by: by,
      updated_by: by,
    }))
    .onConflict((conflict) =>
      conflict.columns(['tenant_id', 'policy']).doUpdateSet({ days, updated_by: by }),
    )
    .returning(['id', 'updated_at'])
    .executeTakeFirstOrThrow();

  const diff: ConfigDiff<'platform.retention'> = [{ field: 'days', from: before, to: days }];
  await context.config.record('platform.retention', saved.id, diff);
  await context.audit.record({
    action: 'platform.retention_policy.changed',
    entityId: saved.id,
    changes: {
      'app.retention_policy.policy': { after: policyId },
      'app.retention_policy.days': { before, after: days },
    },
  });
  return view(policyId, period, { days, updated_at: saved.updated_at });
};
