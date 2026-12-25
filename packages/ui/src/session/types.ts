// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Currency, FormatCountry } from '@pixel-scientists/domain/platform';

/** A membership as these components need it. The API's membership has more, and fits. */
export interface SessionMembership {
  readonly id: string;
  readonly tenant: { readonly slug: string; readonly name: string };
}

/**
 * What these components need of a session. The domain package's `Session`
 * fits it, so the library does not import the API contracts:
 * the app passes in the functions that read and end the session.
 */
export interface SessionData {
  /** Whether MFA is still to come (`enrol`, `verify`), or settled (`complete`, `not_required`). */
  readonly mfa: 'enrol' | 'verify' | 'complete' | 'not_required';
  /** When the session ends unless used (ISO 8601). */
  readonly expiresAt: string;
  /** Until when the last re-authentication counts as recent (ISO 8601), or null. */
  readonly recentAuthUntil?: string | null;
  readonly user: { readonly email: string; readonly name?: string | null };
  readonly permissions: readonly string[];
  /** The tools switched on for the active funder, when the API reports them. */
  readonly modules?: readonly string[] | undefined;
  readonly activeMembership: SessionMembership | null;
  readonly memberships: readonly SessionMembership[];
  /** The active funder's time zone, when the API reports it. */
  readonly timeZone?: string | undefined;
  /** The active funder's base currency, when the API reports it. */
  readonly baseCurrency?: Currency | undefined;
  /** The country whose number and date formats the active funder uses, and the member's own choice, if any. */
  readonly formats?:
    { readonly organisation: FormatCountry; readonly own: FormatCountry | null } | undefined;
  /** The words the active funder uses in place of the shipped ones, by key. */
  readonly wording?: readonly { readonly key: string; readonly text: string }[] | undefined;
  /** How the active funder groups its console menu, when the API reports it. */
  readonly navigation?:
    | {
        readonly sections: readonly { readonly key: string; readonly name: string | null }[];
        readonly pages: readonly { readonly page: string; readonly section: string }[];
      }
    | undefined;
}

export type SessionState =
  | { readonly status: 'loading' }
  /**
   * The session could not be read, which says nothing about whether there is
   * one. `busy` is true when the API refused because of too many requests, so
   * that waiting is what helps, not a look at the connection.
   */
  | { readonly status: 'failed'; readonly busy: boolean }
  /** Nobody is signed in. `reason` says why when the person was signed out, not just absent. */
  | { readonly status: 'signed-out'; readonly reason: 'timeout' | 'signed-out' | null }
  | { readonly status: 'ready'; readonly session: SessionData };

/** True when the session holds the permission. Permissions come from the active membership. */
export function hasPermission(
  session: Pick<SessionData, 'permissions'>,
  permission: string,
): boolean {
  return session.permissions.includes(permission);
}
