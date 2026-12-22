// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The retention policies the classification map names (rule 5): each
// `tenant_policy` rule's policy id, with the platform minimum no tenant can
// go below. The map is the one source; the database checks the same minimums.

import { classification } from '@pixel-scientists/db/classification';
import { moduleOfSchema, moduleReady } from '@pixel-scientists/domain/platform';

function minimums(): ReadonlyMap<string, number> {
  const found = new Map<string, number>();
  for (const columns of Object.values(classification)) {
    for (const { retention } of Object.values(columns)) {
      if (retention.kind !== 'tenant_policy') continue;
      found.set(
        retention.policy,
        Math.max(found.get(retention.policy) ?? 0, retention.minimumDays),
      );
    }
  }
  return new Map([...found].sort(([a], [b]) => a.localeCompare(b)));
}

/** Policy id to platform minimum in days, in id order: the policies a tenant can set. */
export const retentionPolicies: ReadonlyMap<string, number> = minimums();

/**
 * The policies the settings page offers: those of a finished tool. One that
 * only a tool still being built uses is swept like any other and shown to
 * nobody (moduleReady in packages/domain/src/platform/modules.ts).
 */
export const offeredPolicies: ReadonlyMap<string, number> = new Map(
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
 * Every policy the sweep applies, in id order: the settable ones and the
 * fixed-rule ones, which no tenant can set and the database computes alone.
 */
export const sweepPolicies: readonly string[] = (() => {
  const found = new Set(retentionPolicies.keys());
  for (const columns of Object.values(classification)) {
    for (const { retention } of Object.values(columns)) {
      if (retention.kind === 'fixed' && retention.policy !== undefined) {
        found.add(retention.policy);
      }
    }
  }
  return [...found].sort((a, b) => a.localeCompare(b));
})();

/** The audit policy is applied by app.purge_expired_audit(), every other by app.apply_retention(). */
export const AUDIT_POLICY = 'audit';
