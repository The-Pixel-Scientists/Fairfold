// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The consent composition (ADR 0033): the portal's contact preferences, which
// party owns, and the public unsubscribe link. The preference routes need only
// the session. The unsubscribe routes need the unsubscribe secret, so a server
// without marketing email set up has no unsubscribe route, and no link to it.
// The one-click POST's form body is read by the transport app.ts registers
// beside these routes.

import { partyPreferenceRoutes } from '@pixel-scientists/party/contracts';
import {
  partyLastChanges,
  preferenceHandlers,
  type HashAddress,
} from '@pixel-scientists/party/server';

import { addressHash } from '../email/suppression-hash.ts';
import { unsubscribeKeys } from '../email/unsubscribe-token.ts';
import { unsubscribeRoutes, unsubscribeStoreOn } from '../public/unsubscribe/index.ts';
import { route, type Route } from '../routes/register.ts';
import { hashingKeys } from './engage-service.ts';
import type { ModuleDependencies, ModuleFactory } from './types.ts';

/** Hashes the address a stop is kept with, on a server with the marketing secrets; none is kept without. */
export function stopHasher(deps: Pick<ModuleDependencies, 'settings'>): HashAddress {
  const keys = hashingKeys(deps);
  return (tenantId, address) => (keys === undefined ? null : addressHash(keys, tenantId, address));
}

export const consentComposition: ModuleFactory = ({ database, settings, platform }) => {
  const preferences = preferenceHandlers({ refuse: platform.refuse });
  const routes: Route[] = [
    route(partyPreferenceRoutes.getPreferences, preferences.getPreferences),
    route(partyPreferenceRoutes.changePreference, preferences.changePreference, {
      lastChange: partyLastChanges.preference,
    }),
  ];

  if (settings.marketing !== undefined) {
    const { current, versions } = settings.marketing.unsubscribe;
    routes.push(
      ...unsubscribeRoutes({
        keys: unsubscribeKeys(
          new Map([...versions].map(([version, secret]) => [version, secret.reveal()])),
          current,
        ),
        store: unsubscribeStoreOn(database.pool),
      }),
    );
  }

  return { routes };
};
