// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A tenant's own words and the stages its new rounds start with (migration
// 0190). The settings page sends both whole. A change writes a
// `platform.tenant` configuration version and `platform.tenant.updated`
// with what changed: words are configuration, never personal data, so their
// values are recorded. Stored words for keys the catalogue no longer has are
// kept as they are and never read.

import {
  messages,
  readDefaultStages,
  readWording,
  wordingEntries,
  wordingKeys,
  type Wording,
  type WordingEntry,
} from '@pixel-scientists/domain/platform';
import type {
  ConfigDiff,
  getWording,
  updateWording,
} from '@pixel-scientists/domain/platform/settings';

import { sameRoleName } from '@pixel-scientists/domain/platform/team';

import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import type { Handler } from '../../routes/register.ts';
import { settingsTables } from './tables.ts';

async function readStored(tx: TenantTransaction, tenant: string, lock = false) {
  const query = settingsTables(tx)
    .selectFrom('app.tenant')
    .select(['wording', 'default_stages', 'updated_at'])
    .where('id', '=', tenant);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirstOrThrow();
  return {
    stored: row.wording,
    defaultStages: readDefaultStages(row.default_stages),
    updatedAt: row.updated_at,
  };
}

/** The tenant's own words and default stages, for the session and the modules. */
export async function tenantWording(
  tx: TenantTransaction,
  tenant: string,
): Promise<{ wording: Wording; defaultStages: string[] }> {
  const { stored, defaultStages } = await readStored(tx, tenant);
  return { wording: readWording(stored), defaultStages };
}

/** Refuses a new word for a role that one of the funder's own roles already has as its name (#1194). */
async function checkRoleWords(
  tx: TenantTransaction,
  sent: readonly WordingEntry[],
  was: Wording,
): Promise<void> {
  const own = await tx
    .$extendTables<{ 'app.tenant_role': { name: string | null } }>()
    .selectFrom('app.tenant_role')
    .select('name')
    .where('name', 'is not', null)
    .execute();
  const errors = sent.flatMap(({ key, text }, index) =>
    key.startsWith('role.') &&
    was[key] !== text &&
    own.some(({ name }) => name !== null && sameRoleName(name, text))
      ? [{ field: `body.words.${String(index)}.text`, message: messages.roleNameTaken }]
      : [],
  );
  if (errors.length > 0) throw new ApiError(400, undefined, { errors });
}

const answer = (wording: Wording, defaultStages: readonly string[], updatedAt: Date) => ({
  words: wordingEntries(wording),
  defaultStages: [...defaultStages],
  updatedAt: updatedAt.toISOString(),
});

export const getWordingHandler: Handler<typeof getWording> = async ({ tx, context }) => {
  const { stored, defaultStages, updatedAt } = await readStored(tx, context.session.tenant);
  return answer(readWording(stored), defaultStages, updatedAt);
};

export const updateWordingHandler: Handler<typeof updateWording> = async ({
  tx,
  context,
  input,
}) => {
  const tenant = context.session.tenant;
  const before = await readStored(tx, tenant, true);
  const was = readWording(before.stored);
  const now: Wording = Object.fromEntries(input.body.words.map(({ key, text }) => [key, text]));
  const stages = input.body.defaultStages;
  await checkRoleWords(tx, input.body.words, was);

  const diff: ConfigDiff<'platform.tenant'> = [];
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  const changedWords = wordingKeys.filter((key) => was[key] !== now[key]);
  for (const key of changedWords) {
    diff.push({ field: 'wording', key, from: was[key] ?? null, to: now[key] ?? null });
  }
  if (changedWords.length > 0) {
    // As a list of `key: word`, which the audit writer keeps; a key back at its default is left out.
    const only = (wording: Wording) =>
      changedWords.flatMap((key) =>
        wording[key] === undefined ? [] : [`${key}: ${wording[key]}`],
      );
    changes['app.tenant.wording'] = { before: only(was), after: only(now) };
  }
  if (JSON.stringify(before.defaultStages) !== JSON.stringify(stages)) {
    diff.push({ field: 'defaultStages', from: before.defaultStages, to: stages });
    changes['app.tenant.default_stages'] = { before: before.defaultStages, after: stages };
  }
  if (diff.length === 0) return answer(was, before.defaultStages, before.updatedAt);

  // Words stored for keys the catalogue has dropped stay, in case the key returns.
  const kept =
    typeof before.stored === 'object' && before.stored !== null && !Array.isArray(before.stored)
      ? Object.fromEntries(
          Object.entries(before.stored).filter(
            ([key]) => !(wordingKeys as readonly string[]).includes(key),
          ),
        )
      : {};
  const { updated_at: updatedAt } = await settingsTables(tx)
    .updateTable('app.tenant')
    .set({ wording: JSON.stringify({ ...kept, ...now }), default_stages: JSON.stringify(stages) })
    .where('id', '=', tenant)
    .returning('updated_at')
    .executeTakeFirstOrThrow();
  await context.config.record('platform.tenant', tenant, diff);
  await context.audit.record({ action: 'platform.tenant.updated', entityId: tenant, changes });
  return answer(now, stages, updatedAt);
};
