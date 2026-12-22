// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  LinkButton,
  Nothing,
  Panel,
  Stats,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';

import type { Supporter } from '../contracts/index.ts';
import { findSupporter } from './loaders.ts';
import { supporterPath } from './paths.ts';
import { giftColumns } from './tables.tsx';
import { count, formatDate, money, promisedWords } from './words.ts';

const GIFTS_SHOWN = 5;

function Giving({ found }: { found: Supporter }) {
  const { supporter, currency, lastGiftOn, promises } = found;
  return (
    <Panel
      title="Giving"
      actions={<LinkButton to={supporterPath(supporter.id)}>Open in Fundraising</LinkButton>}
    >
      <Stats
        label="What they have given"
        items={[
          {
            label: 'Given in all',
            value: money(found.givenMinor, currency),
            detail: count(found.gifts, 'gift'),
          },
          {
            label: 'Latest gift',
            value: lastGiftOn === null ? 'None yet' : formatDate(lastGiftOn),
          },
          { label: 'Promised', value: promisedWords(promises) },
        ]}
      />
      <DataTable
        caption="Their latest gifts"
        captionHidden
        columns={giftColumns(true)}
        rows={found.recentGifts.slice(0, GIFTS_SHOWN)}
        rowKey={(gift) => gift.id}
        empty={<Nothing>No gifts yet.</Nothing>}
      />
    </Panel>
  );
}

/** What someone on the shared record gave. Nothing for anybody Fundraising does not know. */
function GivingPanel({ partyId }: { partyId: string }) {
  const { state, retry } = useLoad(findSupporter, partyId);
  return (
    <WhenLoaded state={state} label="Loading what they gave" retry={retry}>
      {(found) => found !== null && <Giving found={found} />}
    </WhenLoaded>
  );
}

export const OrganisationGivingPanel = ({ organisationId }: { organisationId: string }) => (
  <GivingPanel partyId={organisationId} />
);

export const PersonGivingPanel = ({ personId }: { personId: string }) => (
  <GivingPanel partyId={personId} />
);
