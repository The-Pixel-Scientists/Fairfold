// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { PageHeader, useLoad, useNavigate, WhenLoaded } from '@pixel-scientists/ui';

import { updateBid } from '../contracts/index.ts';
import { BidForm } from './BidForm.tsx';
import { loadBidToEdit } from './loaders.ts';
import { Gate, useParam } from './Page.tsx';
import { bidPath, BIDS_PATH, FINDER_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';

function Page() {
  const bidId = useParam('bidId');
  const navigate = useNavigate();
  const { state, retry } = useLoad(loadBidToEdit, bidId);
  return (
    <>
      <PageHeader
        title="Change a bid"
        breadcrumbs={[
          { label: 'Bid Manager', to: FINDER_PATH },
          { label: 'Bids', to: BIDS_PATH },
          ...(state.status === 'ready'
            ? [{ label: state.value.bid.title, to: bidPath(bidId) }]
            : []),
          { label: 'Change' },
        ]}
      />
      <SectionNav />
      <WhenLoaded state={state} label="Loading the bid" retry={retry}>
        {({ bid, choices }) => (
          <BidForm
            bid={bid}
            choices={choices}
            start={{ funderId: '', fundId: '', ownerId: '' }}
            submit="Save bid"
            cancel={bidPath(bidId)}
            save={async (body) => {
              await call(updateBid, { params: { bidId }, body });
              navigate(bidPath(bidId));
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function EditBidPage() {
  return (
    <Gate permission="finder.bids.manage" title="Change a bid">
      <Page />
    </Gate>
  );
}
