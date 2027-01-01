// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the portal takes rights requests: one row for a tenant that has
// changed anything, and the shipped setting for one that has not.

import type { PortalSetting, SavedPortalSetting } from '../../contracts/index.ts';
import type { ConfigDiff } from '@pixel-scientists/domain/platform/settings';
import { iso, privacyDb, type Args, type Tx } from '../context.ts';

/** Taking requests is on as shipped: a request counts whichever way it arrives, and here it cannot be lost. */
const SHIPPED: SavedPortalSetting = {
  takesRequests: true,
  staffCheck: false,
  introduction: '',
  updatedAt: null,
};

async function readSavedSetting(tx: Tx): Promise<SavedPortalSetting> {
  const row = await privacyDb(tx)
    .selectFrom('privacy.portal_setting')
    .select(['takes_requests', 'staff_check', 'introduction', 'updated_at'])
    .executeTakeFirst();
  return row === undefined
    ? SHIPPED
    : {
        takesRequests: row.takes_requests,
        staffCheck: row.staff_check,
        introduction: row.introduction,
        updatedAt: iso(row.updated_at),
      };
}

/** As the portal reads it, which has no use for when it changed. */
export async function readPortalSetting(tx: Tx): Promise<PortalSetting> {
  const { takesRequests, staffCheck, introduction } = await readSavedSetting(tx);
  return { takesRequests, staffCheck, introduction };
}

export function settingHandlers() {
  const getPortalSetting = ({ tx }: Args<unknown>) => readSavedSetting(tx);

  async function updatePortalSetting({
    tx,
    context,
    input,
  }: Args<{ body: PortalSetting }>): Promise<SavedPortalSetting> {
    const after = input.body;
    const before = await readSavedSetting(tx);
    const diff = (['takesRequests', 'staffCheck', 'introduction'] as const).flatMap((field) =>
      before[field] === after[field] ? [] : [{ field, from: before[field], to: after[field] }],
    ) as ConfigDiff<'privacy.portal_setting'>;
    if (diff.length === 0) return before;

    const values = {
      takes_requests: after.takesRequests,
      staff_check: after.staffCheck,
      introduction: after.introduction,
      updated_by: context.membership.id,
    };
    const { id } = await privacyDb(tx)
      .insertInto('privacy.portal_setting')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((oc) => oc.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.config.record('privacy.portal_setting', id, diff);
    await context.audit.record({
      action: 'privacy.portal_setting.changed',
      entityId: id,
      changes: {
        'privacy.portal_setting.takes_requests': {
          before: before.takesRequests,
          after: after.takesRequests,
        },
        'privacy.portal_setting.staff_check': {
          before: before.staffCheck,
          after: after.staffCheck,
        },
      },
    });
    return readSavedSetting(tx);
  }

  return { getPortalSetting, updatePortalSetting };
}
