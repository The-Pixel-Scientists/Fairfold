// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The accounts packages Fairfold can link to (ADR 0073), each by the key it
// has in the contracts. Another package is one more entry here and an
// adapter that answers `AccountsClient`. The file a member imports by hand
// has none: files.ts makes it, and the worker has nothing to do for it.

import type { AccountsKind, AccountsPackageKey } from '../../contracts/index.ts';
import { AccountsFailure, type OpenPackage } from './package.ts';
import { practiceClient } from './practice.ts';
import { xeroClient, xeroLink } from './xero.ts';

/** Opens a package, whose calls go out through `fetch`. */
export const openPackages =
  (fetch: typeof globalThis.fetch): OpenPackage =>
  (key, credentials) => {
    if (key === 'practice') return practiceClient;
    if (key === 'file') throw new Error('A package that takes a file is asked nothing.');
    if (credentials === null) throw new AccountsFailure('no_secret', 'stops');
    return xeroClient({ credentials, fetch });
  };

const links: Readonly<
  Record<AccountsPackageKey, (kind: AccountsKind, id: string, settles: boolean) => string | null>
> = { xero: xeroLink, file: () => null, practice: () => null };

/** A record's own page in the package, where it has one. */
export const packageLink = (
  key: AccountsPackageKey,
  kind: AccountsKind,
  externalId: string,
  settles: boolean,
): string | null => links[key](kind, externalId, settles);
