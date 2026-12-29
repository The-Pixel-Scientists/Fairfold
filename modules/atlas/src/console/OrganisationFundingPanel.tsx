// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who else funds an organisation, for its page in CRM, and beside an
// application from it. Neither shows where whoever runs the server has named
// no source of open grants data: Funding Map says how to.

import { Panel, Stats, WhenLoaded } from '@pixel-scientists/ui';

import type { OrganisationFunding } from '../contracts/index.ts';
import { Credits } from './Credits.tsx';
import {
  AboutFigures,
  FunderBars,
  mostFrom,
  SameName,
  sumUp,
  useOrganisationFunding,
} from './OrganisationFunding.tsx';
import { LinkButton } from './Page.tsx';
import { organisationFundingPath } from './paths.ts';
import { count, formatDay, number, shortMoney } from './words.ts';

const TITLE = 'Who else funds them';

/** The key figures, for a page with room for tiles. */
export function FundingStats({ funding }: { funding: OrganisationFunding }) {
  const { currency, lastAwardedOn } = funding;
  return (
    <Stats
      label="What other funders have published"
      items={[
        { label: 'Money from others', value: shortMoney(funding.amountMinor, currency) },
        { label: 'Grants', value: number(funding.grants) },
        { label: 'Other funders', value: number(funding.funderCount) },
        {
          label: 'Newest grant',
          value: lastAwardedOn === null ? 'None' : lastAwardedOn.slice(0, 4),
          ...(lastAwardedOn !== null && { detail: formatDay(lastAwardedOn) }),
        },
      ]}
    />
  );
}

export function OrganisationFundingPanel({ organisationId }: { organisationId: string }) {
  const { state, retry, change } = useOrganisationFunding(organisationId);
  return (
    <WhenLoaded state={state} label="Loading who else funds them" retry={retry}>
      {(funding) =>
        funding.hasData && (
          <Panel
            title={TITLE}
            actions={
              funding.grants > 0 && (
                <LinkButton to={organisationFundingPath(organisationId)}>
                  See every grant
                </LinkButton>
              )
            }
          >
            <p className="max-w-prose text-body text-ink">{mostFrom(funding) ?? sumUp(funding)}</p>
            {funding.grants > 0 && (
              <>
                <FundingStats funding={funding} />
                <FunderBars funding={funding} most={5} />
              </>
            )}
            <AboutFigures funding={funding} onRecord />
            <SameName funding={funding} onChange={change} />
            <Credits credits={funding.credits} licences={funding.licences} headingLevel="h3" />
          </Panel>
        )
      }
    </WhenLoaded>
  );
}

/** The same in a narrow column: the sum, the funders, and a way to the rest. */
export function ApplicationFundingPanel({
  organisation,
}: {
  organisation: { readonly id: string; readonly name: string } | null;
}) {
  return organisation === null ? null : <Beside organisationId={organisation.id} />;
}

function Beside({ organisationId }: { organisationId: string }) {
  const { state, retry } = useOrganisationFunding(organisationId);
  return (
    <WhenLoaded state={state} label="Loading who else funds them" retry={retry}>
      {(funding) => {
        if (!funding.hasData) return null;
        const names = funding.suggestions.length + funding.moreSuggestions;
        return (
          <Panel title={TITLE}>
            <p className="text-body text-ink">{sumUp(funding)}</p>
            {funding.grants > 0 && <FunderBars funding={funding} most={3} />}
            {names > 0 && (
              <p className="text-body text-ink">
                {count(names, 'published recipient')} {names === 1 ? 'has' : 'have'} the same name
                and may be them.
              </p>
            )}
            <AboutFigures funding={funding} />
            {(funding.grants > 0 || names > 0) && (
              <div>
                <LinkButton to={organisationFundingPath(organisationId)}>
                  {funding.grants > 0 ? 'See every grant' : 'Look at the same names'}
                </LinkButton>
              </div>
            )}
            <Credits credits={funding.credits} licences={funding.licences} headingLevel="h3" />
          </Panel>
        );
      }}
    </WhenLoaded>
  );
}
