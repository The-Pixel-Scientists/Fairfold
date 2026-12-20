// SPDX-License-Identifier: AGPL-3.0-or-later

import { DEFAULT_CONSENT_PURPOSE } from '@pixel-scientists/domain/platform';
import type { ConsentChannel, ConsentPurpose } from '@pixel-scientists/party/contracts';

const channelWords = {
  email: 'emails',
  sms: 'text messages',
  phone: 'phone calls',
  post: 'post',
} as const satisfies Record<ConsentChannel, string>;

const oneOf = {
  email: 'email',
  sms: 'text message',
  phone: 'phone call',
  post: 'letter',
} as const satisfies Record<ConsentChannel, string>;

/**
 * "emails about future funding", or "this kind of email" for one of the
 * funder's own purposes: the link holds no words, and the page shows no
 * tenant's settings before the person is known.
 */
export function whatStops(purpose: ConsentPurpose, channel: ConsentChannel): string {
  return purpose === DEFAULT_CONSENT_PURPOSE
    ? `${channelWords[channel]} about future funding`
    : `this kind of ${oneOf[channel]}`;
}
