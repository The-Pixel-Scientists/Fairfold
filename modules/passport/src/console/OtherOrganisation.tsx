// SPDX-License-Identifier: AGPL-3.0-or-later

import { Notice, SummaryList } from '@pixel-scientists/ui';

import type { OtherOrganisation } from '../contracts/index.ts';

const side = ({ name, numbers }: OtherOrganisation['asked']): string =>
  numbers.length === 0
    ? `${name}, no registered number given`
    : `${name}, registered number ${numbers.join(' and ')}`;

/** Said above a profile whose name or registered number is not the asked organisation's. */
export function OtherOrganisationNotice({ other }: { other: OtherOrganisation }) {
  return (
    <Notice tone="warning" title="This may be a different organisation">
      <p>
        The profile that came back does not match the organisation you asked. Check with them before
        you rely on it.
      </p>
      <SummaryList
        items={[
          { term: 'You asked', value: side(other.asked) },
          { term: 'The profile is for', value: side(other.sent) },
        ]}
      />
    </Notice>
  );
}
