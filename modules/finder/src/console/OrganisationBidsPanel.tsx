// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the organisation has asked of a funder, on that funder's page in CRM.
// Nothing for an organisation nobody has linked to a funder in Bid Manager.

import { Link, Panel, Stats, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import type { OrganisationBids } from '../contracts/index.ts';
import { findOrganisationBids } from './loaders.ts';
import { BidTable, MissingRates } from './parts.tsx';
import { funderPath } from './paths.ts';
import { number, shortMoney } from './words.ts';

function Bids({ found }: { found: OrganisationBids }) {
  const { funders, bids, won, lost, openBids } = found;
  const several = funders.length > 1;
  return (
    <Panel
      title="Our bids to them"
      actions={
        <span className="flex flex-wrap gap-x-4 gap-y-1 text-body">
          {funders.map(({ id, name }) => (
            <Link key={id} to={funderPath(id)}>
              {several ? name : 'Open in Bid Manager'}
            </Link>
          ))}
        </span>
      }
    >
      <MissingRates currencies={found.missingRates} />
      <Stats
        label="How bids to them have gone"
        items={[
          { label: 'Open bids', value: number(openBids) },
          {
            label: 'Won',
            value: number(won),
            detail: `${number(lost)} not successful`,
          },
          { label: 'Money won', value: shortMoney(found.wonMinor, found.currency) },
        ]}
      />
      <BidTable
        caption="The newest bids to them"
        bids={bids}
        withFunder={several}
        empty="No bids yet."
      />
    </Panel>
  );
}

export function OrganisationBidsPanel({ organisationId }: { organisationId: string }) {
  const { state, retry } = useLoad(findOrganisationBids, organisationId);
  return (
    <WhenLoaded state={state} label="Loading our bids to them" retry={retry}>
      {(found) => found !== null && <Bids found={found} />}
    </WhenLoaded>
  );
}
