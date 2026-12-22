// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  EmptyState,
  PageHeader,
  useLoad,
  useLocation,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { addBid } from '../contracts/index.ts';
import { BidForm } from './BidForm.tsx';
import { loadBidForm } from './loaders.ts';
import type { BidFormChoices } from './loaders.ts';
import { Gate, LinkButton } from './Page.tsx';
import { bidPath, BIDS_PATH, FINDER_PATH, FUNDERS_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { useOwnId } from './useOwnId.ts';

function Form({ choices }: { choices: BidFormChoices }) {
  const navigate = useNavigate();
  const { search } = useLocation();
  const own = useOwnId();
  const { funders, owners } = choices;
  // The link may name a fund, a funder or both. Anything it names wrongly is left out.
  const asked = new URLSearchParams(search);
  const fundId = asked.get('fund') ?? '';
  const funder =
    funders.find(({ funds }) => funds.some(({ id }) => id === fundId)) ??
    funders.find(({ id }) => id === asked.get('funder'));
  if (funders.length === 0) {
    return (
      <EmptyState
        title="Add a funder first"
        action={
          <LinkButton to={FUNDERS_PATH} variant="primary">
            Go to funders
          </LinkButton>
        }
      >
        <p>A bid asks somebody for money, so it needs a funder to ask.</p>
      </EmptyState>
    );
  }
  return (
    <BidForm
      choices={choices}
      start={{
        funderId: funder?.id ?? '',
        fundId: funder?.funds.some(({ id }) => id === fundId) === true ? fundId : '',
        ownerId: owners.find(({ id }) => id === own)?.id ?? owners[0]?.id ?? '',
      }}
      submit="Start bid"
      cancel={BIDS_PATH}
      save={async (body) => {
        const { id } = await call(addBid, { body });
        navigate(bidPath(id));
      }}
    />
  );
}

function Page() {
  const { state, retry } = useLoad(loadBidForm);
  return (
    <>
      <PageHeader
        title="Start a bid"
        description="A title and a funder are enough to start. The rest can follow."
        breadcrumbs={[
          { label: 'Bid Manager', to: FINDER_PATH },
          { label: 'Bids', to: BIDS_PATH },
          { label: 'Start a bid' },
        ]}
      />
      <SectionNav />
      <WhenLoaded state={state} label="Loading the form" retry={retry}>
        {(choices) => <Form choices={choices} />}
      </WhenLoaded>
    </>
  );
}

export default function NewBidPage() {
  return (
    <Gate permission="finder.bids.manage" title="Start a bid">
      <Page />
    </Gate>
  );
}
