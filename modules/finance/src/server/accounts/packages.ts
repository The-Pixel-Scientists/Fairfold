// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The accounts packages Fairfold can link to (ADR 0073), each by the key it
// has in the contracts. Another package is one more entry here and an
// adapter that answers `AccountsClient`. The file a member imports by hand
// has none: files.ts makes it, and the worker has nothing to do for it.

import type { AccountsKind, AccountsLink, AccountsPackageKey } from '../../contracts/index.ts';
import { intacctClient } from './intacct.ts';
import { AccountsFailure, type OpenPackage, type OpenSignIn } from './package.ts';
import { practiceClient } from './practice.ts';
import { quickbooksClient, quickbooksLink, quickbooksSignIn } from './quickbooks.ts';
import { xeroClient, xeroLink } from './xero.ts';

/** Opens a package, whose calls go out through `fetch`. */
export const openPackages =
  (fetch: typeof globalThis.fetch): OpenPackage =>
  (key, credentials, signedIn) => {
    if (key === 'practice') return practiceClient;
    if (key === 'file') throw new Error('A package that takes a file is asked nothing.');
    if (credentials === null) throw new AccountsFailure('no_secret', 'stops');
    if (key === 'xero') return xeroClient({ credentials, fetch });
    if (key === 'intacct') return intacctClient({ credentials, fetch });
    if (signedIn === undefined) throw new AccountsFailure('sign_in_again', 'stops');
    return quickbooksClient({ ...signedIn, testCompany: credentials.testCompany, fetch });
  };

/** What a member's sign-in to a package is swapped for, and renewed with. */
export const openSignIns =
  (fetch: typeof globalThis.fetch): OpenSignIn =>
  (key, credentials) => {
    if (key !== 'quickbooks') throw new Error('No one signs in to this package.');
    return quickbooksSignIn({ credentials, fetch });
  };

const links: Readonly<
  Partial<
    Record<
      AccountsPackageKey,
      (kind: AccountsKind, id: string, settles: boolean, testCompany: boolean) => string | null
    >
  >
> = {
  xero: xeroLink,
  quickbooks: (_kind, id, _settles, testCompany) => quickbooksLink(id, testCompany),
};

/** A record's own page in the package, where it has one. */
export const packageLink = (
  link: Pick<AccountsLink, 'package' | 'testCompany'>,
  kind: AccountsKind,
  externalId: string,
  settles: boolean,
): string | null => links[link.package]?.(kind, externalId, settles, link.testCompany) ?? null;
