// SPDX-License-Identifier: AGPL-3.0-or-later

import { consentChannelLabels } from '@pixel-scientists/party/contracts';
import type { ConsentChannel } from '@pixel-scientists/party/contracts';

/** "News about future funding rounds, by email": the funder's words for what the person would receive, and how. */
export function preferenceLabel(description: string, channel: ConsentChannel): string {
  return `${description}, by ${consentChannelLabels[channel].toLowerCase()}`;
}
