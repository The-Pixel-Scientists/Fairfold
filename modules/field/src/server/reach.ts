// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which kinds of record a member may use in the Field App now: the tool is
// switched on for the tenant and the member holds the tool's own permission.
// A record of any other kind reads as missing.

import type { FieldContext, FieldDependencies, Tx } from './context.ts';
import { readSettings } from './settings.ts';
import type { FieldSource } from './source.ts';

export interface Reach<Context> {
  /** By kind: the sources whose records the member may read and change. */
  readonly sources: ReadonlyMap<string, FieldSource<Tx, Context>>;
  /** Those the organisation also lets go on a phone. */
  readonly offered: readonly FieldSource<Tx, Context>[];
}

export async function reachOf<Context extends FieldContext>(
  deps: FieldDependencies<Context>,
  tx: Tx,
  context: Context,
): Promise<Reach<Context>> {
  const on = await deps.toolsOn(tx);
  const sources = deps
    .sources()
    .filter(
      ({ module, permission }) => on.has(module) && context.membership.permissions.has(permission),
    );
  const { kindsOff } = await readSettings(tx);
  return {
    sources: new Map(sources.map((source) => [source.kind, source])),
    offered: sources.filter(({ kind }) => !kindsOff.includes(kind)),
  };
}
