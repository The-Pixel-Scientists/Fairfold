// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether a membership still lets its account into an app (#1199). Only
// staff are suspended or removed by an administrator, so that status is
// about the console: what a colleague does in the portal, as an applicant or
// a trustee, goes on. A membership of portal roles alone is removed only by
// an erasure, and then it lets nobody in anywhere.

import type { ExpressionBuilder } from '@pixel-scientists/db';
import { roles, type App, type Role } from '@pixel-scientists/domain/platform';

const portalRoles = (Object.keys(roles) as Role[]).filter((role) => roles[role].app === 'portal');

interface Columns {
  roles: string[];
  status: string;
}

/**
 * The condition that a membership is open to `app`. In the console that is an
 * active one and nothing else. It says nothing about which roles count: a
 * caller still reads those for the app alone (permissionsFor, isRoleOf).
 */
export const openTo =
  <T extends string = 'app.membership'>(app: App, table = 'app.membership' as T) =>
  (given: ExpressionBuilder<Record<T, Columns>, T>) => {
    const eb = given as unknown as ExpressionBuilder<{ m: Columns }, 'm'>;
    const held = `${table}.roles` as 'm.roles';
    const active = eb(`${table}.status` as 'm.status', '=', 'active');
    if (app !== 'portal') return active;
    return eb.or([
      active,
      eb.and([
        eb(held, '&&', eb.val<string[]>(portalRoles)),
        eb.not(eb(held, '<@', eb.val<string[]>(portalRoles))),
      ]),
    ]);
  };
