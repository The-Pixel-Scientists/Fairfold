// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The retention policies the classification map names (rule 5): each
// `tenant_policy` rule's policy id, with the platform minimum no tenant can
// go below and how long a tenant that has set nothing keeps the data. The map
// is the one source; the database checks the same minimums and holds the same
// defaults.

import { classification } from '@pixel-scientists/db/classification';
import { moduleOfSchema, moduleReady } from '@pixel-scientists/domain/platform';

export interface PolicyPeriod {
  /** The least a tenant can set. */
  readonly minimumDays: number;
  /** How long a tenant that has set nothing keeps the data: the minimum unless the map says longer. */
  readonly defaultDays: number;
}

function periods(): ReadonlyMap<string, PolicyPeriod> {
  const found = new Map<string, PolicyPeriod>();
  for (const columns of Object.values(classification)) {
    for (const { retention } of Object.values(columns)) {
      if (retention.kind !== 'tenant_policy') continue;
      const before = found.get(retention.policy);
      const minimumDays = Math.max(before?.minimumDays ?? 0, retention.minimumDays);
      found.set(retention.policy, {
        minimumDays,
        defaultDays: Math.max(before?.defaultDays ?? 0, retention.defaultDays ?? minimumDays),
      });
    }
  }
  return new Map([...found].sort(([a], [b]) => a.localeCompare(b)));
}

/** Each policy a tenant can set with its periods in days, in id order. */
export const retentionPolicies: ReadonlyMap<string, PolicyPeriod> = periods();

/**
 * The policies the settings page offers: those of a finished tool. One that
 * only a tool still being built uses is swept like any other and shown to
 * nobody (moduleReady in packages/domain/src/platform/modules.ts).
 */
export const offeredPolicies: ReadonlyMap<string, PolicyPeriod> = new Map(
  [...retentionPolicies].filter(([policy]) =>
    Object.entries(classification).some(
      ([table, columns]) =>
        moduleReady(moduleOfSchema(table.slice(0, table.indexOf('.')))) &&
        Object.values(columns).some(
          ({ retention }) => retention.kind === 'tenant_policy' && retention.policy === policy,
        ),
    ),
  ),
);

/**
 * Every policy the sweep applies, in id order: the settable ones, the
 * fixed-rule ones, which no tenant can set, and those a tool asks for in its
 * own settings. The database computes the last two alone.
 */
export const sweepPolicies: readonly string[] = (() => {
  const found = new Set(retentionPolicies.keys());
  for (const columns of Object.values(classification)) {
    for (const { retention } of Object.values(columns)) {
      if (
        (retention.kind === 'fixed' ||
          retention.kind === 'last_use' ||
          retention.kind === 'tool_setting') &&
        retention.policy !== undefined
      ) {
        found.add(retention.policy);
      }
    }
  }
  return [...found].sort((a, b) => a.localeCompare(b));
})();

/** The audit policy is applied by app.purge_expired_audit(), every other by app.apply_retention(). */
export const AUDIT_POLICY = 'audit';
