// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  DownloadList,
  LinkButton,
  Nothing,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  useCan,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';

import {
  aidStandingHelp,
  aidStandingLabels,
  aidStandings,
  giftShowLabels,
  giftShows,
  MAX_LIST_ROWS,
} from '../contracts/index.ts';
import type { AidStanding } from '../contracts/index.ts';
import { giftsCsv } from './lists-csv.ts';
import { loadEveryGift, loadGifts } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import { FUNDRAISING_PATH, GIFTS_PATH, IMPORT_PATH, NEW_GIFT_PATH, PAY_IN_PATH } from './paths.ts';
import { giftColumns } from './tables.tsx';
import { count, sums } from './words.ts';

const TITLE = 'Gifts';

/** Where a link from another record narrows the list, and the words for it. */
const narrowed: Readonly<Record<string, string>> = {
  donor: 'one supporter',
  campaign: 'one campaign',
  fund: 'one fund',
  promise: 'one regular gift or pledge',
  legacy: 'one legacy',
  ask: 'one ask',
};

/** Every gift, latest first. */
export default function GiftsPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadGifts, list.key);
  const canGive = useCan('fundraising.gifts.manage');
  const from = Object.keys(narrowed).find((name) => list.value(name) !== '');
  const held = aidStandingHelp[list.value('aid') as AidStanding];
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Money that came in, who it was from, and where it stands for Gift Aid."
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
        actions={
          canGive && (
            <>
              <LinkButton to={IMPORT_PATH}>Import gifts</LinkButton>
              <LinkButton to={PAY_IN_PATH}>Pay gifts in</LinkButton>
              <LinkButton to={NEW_GIFT_PATH} variant="primary">
                Record a gift
              </LinkButton>
            </>
          )
        }
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading gifts" retry={retry}>
        {({ list: found, settings, choices }) => (
          <Panel title="Gifts found">
            <PagedToolbar
              list={list}
              search="Donor or reference"
              filters={[
                {
                  name: 'show',
                  label: 'Show',
                  options: giftShows.map((show) => ({ value: show, label: giftShowLabels[show] })),
                },
                {
                  name: 'aid',
                  label: 'Gift Aid',
                  options: [
                    { value: '', label: 'Any' },
                    ...aidStandings.map((aid) => ({ value: aid, label: aidStandingLabels[aid] })),
                  ],
                },
                {
                  name: 'method',
                  label: 'Paid by',
                  options: [
                    { value: '', label: 'Any way' },
                    ...settings.words.methods.map((word) => ({
                      value: word.key,
                      label: word.label,
                    })),
                  ],
                },
                {
                  name: 'campaign',
                  label: 'Campaign',
                  options: [
                    { value: '', label: 'Any or none' },
                    ...choices.campaigns.map((campaign) => ({
                      value: campaign.id,
                      label: campaign.name,
                    })),
                  ],
                },
              ]}
              found={[
                `${count(found.total, 'gift')}${from === undefined ? '' : ` from ${narrowed[from] ?? ''}`}`,
                sums(found.totals),
              ]
                .filter((words) => words !== null)
                .join(', ')}
            >
              {from !== undefined && <LinkButton to={GIFTS_PATH}>Every gift</LinkButton>}
              <DownloadList
                list="gifts"
                noun="gifts"
                total={found.total}
                max={MAX_LIST_ROWS}
                filters={Object.fromEntries(
                  ['show', 'aid', 'method', ...Object.keys(narrowed)].map((name) => [
                    name,
                    list.value(name),
                  ]),
                )}
                searched={list.value('q') !== ''}
                read={async () => giftsCsv(await loadEveryGift(list.key))}
              />
            </PagedToolbar>
            {held !== undefined && <p className="text-body text-ink">{held}</p>}
            <DataTable
              caption="Gifts, latest first"
              captionHidden
              columns={giftColumns()}
              rows={found.gifts}
              rowKey={(gift) => gift.id}
              empty={<Nothing>No gifts match.</Nothing>}
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of gifts"
            />
          </Panel>
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
