// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the organisation calls each kind of change to a grant, and which it
// uses (ADR 0097). A tenant that has saved none has what ships.

import {
  savedChangeKindsSchema,
  shippedChangeKinds,
  type ChangeKind,
  type ChangeKindsInput,
  type SavedChangeKinds,
  type VariationRequestKind,
} from '../../contracts/index.ts';
import type { Args } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { requestDb } from './tables.ts';

export async function readChangeKinds(tx: Tx): Promise<SavedChangeKinds> {
  const row = await requestDb(tx)
    .selectFrom('grants.change_setting')
    .select(['kinds', 'updated_at'])
    .executeTakeFirst();
  if (row === undefined) return { kinds: [...shippedChangeKinds], updatedAt: null };
  const saved = savedChangeKindsSchema.parse({
    kinds: row.kinds,
    updatedAt: new Date(row.updated_at).toISOString(),
  });
  // In the order that ships, with a kind added since it was saved as it ships.
  const byKind = new Map(saved.kinds.map((kind) => [kind.kind, kind]));
  return { ...saved, kinds: shippedChangeKinds.map((kind) => byKind.get(kind.kind) ?? kind) };
}

export interface ChangeKinds {
  readonly used: ChangeKind[];
  readonly label: (kind: VariationRequestKind) => string;
  readonly uses: (kind: VariationRequestKind) => boolean;
}

export async function changeKinds(tx: Tx): Promise<ChangeKinds> {
  const { kinds } = await readChangeKinds(tx);
  const labels = new Map(kinds.map(({ kind, label }) => [kind, label]));
  const used = kinds.filter((kind) => kind.used);
  return {
    used,
    label: (kind) => labels.get(kind) ?? kind,
    uses: (kind) => used.some((one) => one.kind === kind),
  };
}

export function changeKindHandlers() {
  const getChangeKinds = ({ tx }: Args<unknown>): Promise<SavedChangeKinds> => readChangeKinds(tx);

  async function setChangeKinds({
    tx,
    context,
    input,
  }: Args<{ body: ChangeKindsInput }>): Promise<SavedChangeKinds> {
    const before = await readChangeKinds(tx);
    const values = {
      kinds: JSON.stringify(input.body.kinds),
      updated_by: context.membership.id,
    };
    const { id } = await requestDb(tx)
      .insertInto('grants.change_setting')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    const after = await readChangeKinds(tx);
    const shown = ({ kinds }: SavedChangeKinds) =>
      kinds.map(({ kind, label, used }) => `${kind}: ${label}${used ? '' : ' (not used)'}`);
    await context.audit.record({
      action: 'grants.change_setting.changed',
      entityId: id,
      changes: { 'grants.change_setting.kinds': { before: shown(before), after: shown(after) } },
    });
    return after;
  }

  return { getChangeKinds, setChangeKinds };
}
