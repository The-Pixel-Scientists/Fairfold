// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A route names one permission. Where what it does also shows a record, the
// permission that opens that record is asked for here, so that somebody given
// "export" or "write to" alone still reads nothing through it.

import type { Permission } from '@pixel-scientists/domain/platform';

import { ApiError } from '../problems.ts';

interface Called {
  readonly context: {
    readonly membership: { readonly permissions: ReadonlySet<Permission> };
  };
}

/** The handler, refused to a member who does not hold `permission` as well as the route's own. */
export const alsoNeeds = <H extends (args: never) => Promise<unknown>>(
  permission: Permission,
  handler: H,
): H =>
  ((args: Called) =>
    args.context.membership.permissions.has(permission)
      ? handler(args as never)
      : Promise.reject(new ApiError(403, undefined, { reason: 'not_allowed' }))) as unknown as H;
