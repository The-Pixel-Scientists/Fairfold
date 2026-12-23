// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a tool with restricted records gives the platform (ADR 0037, ADR
// 0081): how its records are reached, and its own approved functions for
// opening one in an emergency and for finding and handing on one that nobody
// can open. The platform never reads the tool's tables itself.

import type { BreakGlassReason } from '@pixel-scientists/domain/platform/team';
import type { Permission, RestrictableRecord } from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../../database.ts';
import type { ReachDescriptor } from '../../policy/reach.ts';

export interface RestrictedRecord {
  readonly descriptor: ReachDescriptor & { readonly record: RestrictableRecord };
  /** The permission that reads one, for telling only people who still hold it. */
  readonly permission: Permission;
  /** The console page that lists them, for an email's link. It never names one. */
  readonly page: `/${string}`;
  /** Opens one for the transaction's member. False, with nothing written, where it is missing or not restricted. */
  readonly open: (
    tx: TenantTransaction,
    grant: {
      readonly recordId: string;
      readonly grantId: string;
      readonly requestId: string;
      readonly reasonCode: BreakGlassReason;
      readonly sealedReason: Buffer;
    },
  ) => Promise<boolean>;
  /** The restricted records that nobody still active can open, by reference. */
  readonly unreached: (
    tx: TenantTransaction,
  ) => Promise<readonly { readonly id: string; readonly reference: string }[]>;
  /** Puts a member on one that nobody can open. False where it cannot be done. */
  readonly handOn: (
    tx: TenantTransaction,
    to: { readonly recordId: string; readonly membershipId: string; readonly requestId: string },
  ) => Promise<boolean>;
}
