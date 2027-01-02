// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a handler leaves out for an API client or a member's agent (ADR
// 0044, ADR 0048 control 4). The policy lets a caller reach a route marked
// `internal` without the personal scope, and the handler that would name a
// person there asks here first.

import type { OutsideCeiling } from './route.ts';

interface Reach {
  readonly ceiling: OutsideCeiling;
}

/** The part of a session that says an API client or an agent is asking; neither for a member. */
export interface OutsideCaller {
  readonly client?: Reach;
  readonly agent?: Reach;
}

/** What stands in for a person's name that the caller may not be given. */
export const NAME_WITHHELD = 'Name withheld';

/** True for an API client or an agent, which are told no decision before it is released. */
export const isOutside = ({ client, agent }: OutsideCaller): boolean =>
  client !== undefined || agent !== undefined;

/** True for an API client or an agent that may be given no personal data. */
export const withholdsNames = ({ client, agent }: OutsideCaller): boolean =>
  [client, agent].some((reach) => reach !== undefined && reach.ceiling !== 'personal');
