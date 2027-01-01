// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a tenant groups its console menu (migration 0240): its sections, their
// names and order, and the section each page sits in. The settings page
// sends the layout whole. A change writes a `platform.tenant` configuration
// version and `platform.tenant.updated` with the sections and pages that
// changed: the layout is configuration, never personal data.

import {
  placedLayout,
  readNavigation,
  type NavigationLayout,
} from '@pixel-scientists/domain/platform';
import type {
  ConfigDiff,
  getNavigation,
  updateNavigation,
} from '@pixel-scientists/domain/platform/settings';

import type { TenantTransaction } from '../../database.ts';
import type { Handler } from '../../routes/register.ts';
import { settingsTables } from './tables.ts';

/** The most changed entries one audit event lists (the audit writer keeps 20). */
const MAX_AUDIT_ENTRIES = 20;

async function readStored(tx: TenantTransaction, tenant: string, lock = false) {
  const query = settingsTables(tx)
    .selectFrom('app.tenant')
    .select(['navigation', 'updated_at'])
    .where('id', '=', tenant);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirstOrThrow();
  return { layout: readNavigation(row.navigation), updatedAt: row.updated_at.toISOString() };
}

/** The tenant's menu layout, for the session. */
export async function tenantNavigation(
  tx: TenantTransaction,
  tenant: string,
): Promise<NavigationLayout> {
  return (await readStored(tx, tenant)).layout;
}

/** A layout as `section key: name` and `page key: section` lines, every page placed. */
function lines(layout: NavigationLayout): string[] {
  const placed = placedLayout(layout);
  return [
    ...placed.sections.map(({ key, name }) => `section ${key}: ${name ?? '(default name)'}`),
    ...placed.pages.map(({ page, section }) => `page ${page}: ${section}`),
  ];
}

export const getNavigationHandler: Handler<typeof getNavigation> = async ({ tx, context }) => {
  const { layout, updatedAt } = await readStored(tx, context.session.tenant);
  return { ...placedLayout(layout), updatedAt };
};

export const updateNavigationHandler: Handler<typeof updateNavigation> = async ({
  tx,
  context,
  input,
}) => {
  const tenant = context.session.tenant;
  const { layout: was, updatedAt } = await readStored(tx, tenant, true);
  const now: NavigationLayout = {
    sections: input.body.sections.map(({ key, name }) => ({ key, name })),
    pages: input.body.pages.map(({ page, section }) => ({ page, section })),
  };
  const before = lines(was);
  const after = lines(now);
  const order = (layout: NavigationLayout) => layout.sections.map(({ key }) => key).join(',');
  const removed = before.filter((line) => !after.includes(line));
  const added = after.filter((line) => !before.includes(line));
  if (removed.length === 0 && added.length === 0 && order(was) === order(now)) {
    return { ...placedLayout(was), updatedAt };
  }

  const diff: ConfigDiff<'platform.tenant'> = [
    { field: 'navigation', from: before.slice(0, 40), to: after.slice(0, 40) },
  ];
  const { updated_at: at } = await settingsTables(tx)
    .updateTable('app.tenant')
    .set({ navigation: JSON.stringify(now) })
    .where('id', '=', tenant)
    .returning('updated_at')
    .executeTakeFirstOrThrow();
  await context.config.record('platform.tenant', tenant, diff);
  await context.audit.record({
    action: 'platform.tenant.updated',
    entityId: tenant,
    changes: {
      'app.tenant.navigation': {
        before: removed.slice(0, MAX_AUDIT_ENTRIES),
        after: added.slice(0, MAX_AUDIT_ENTRIES),
      },
    },
  });
  return { ...placedLayout(now), updatedAt: at.toISOString() };
};
