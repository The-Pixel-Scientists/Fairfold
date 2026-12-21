// SPDX-License-Identifier: AGPL-3.0-or-later

import { DEFAULT_CONSENT_PURPOSE } from '@pixel-scientists/domain/platform';
import type { Consent, Preferences, Profile } from '@pixel-scientists/party/contracts';

/**
 * The latest choice about being emailed about future funding, if there is one.
 * A funder may offer other purposes too (#326), so it is the email consent
 * for the future funding purpose only.
 */
export function futureFundingChoice(profile: Profile): Consent | undefined {
  return profile.consents.find(
    ({ channel, purpose }) => channel === 'email' && purpose === DEFAULT_CONSENT_PURPOSE,
  );
}

/** Whether the person has said yes or no to every purpose the funder offers now. */
export function choseEveryPurpose({ preferences }: Preferences): boolean {
  return preferences.every(({ archived, state }) => archived || state !== null);
}
