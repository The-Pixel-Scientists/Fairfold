// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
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

import { campaignShowLabels, campaignShows } from '../contracts/index.ts';
import { loadCampaigns } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import { FUNDRAISING_PATH, NEW_CAMPAIGN_PATH } from './paths.ts';
import { campaignColumns } from './tables.tsx';
import { count } from './words.ts';

const TITLE = 'Campaigns';

/** Campaigns and the appeals inside them, with what each has raised. */
export default function CampaignsPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadCampaigns, list.key);
  const canPlan = useCan('fundraising.campaigns.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="What you are raising money for, and how close each one is to its target."
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
        actions={
          canPlan && (
            <LinkButton to={NEW_CAMPAIGN_PATH} variant="primary">
              Add a campaign
            </LinkButton>
          )
        }
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading campaigns" retry={retry}>
        {({ list: found, words }) => (
          <Panel title="Campaigns found">
            <PagedToolbar
              list={list}
              search="Name"
              filters={[
                {
                  name: 'show',
                  label: 'Show',
                  options: campaignShows.map((show) => ({
                    value: show,
                    label: campaignShowLabels[show],
                  })),
                },
                {
                  name: 'kind',
                  label: 'Kind',
                  options: [
                    { value: '', label: 'Any kind' },
                    ...words.campaignKinds.map((word) => ({ value: word.key, label: word.label })),
                  ],
                },
              ]}
              found={count(found.total, 'campaign')}
            />
            <DataTable
              caption="Campaigns, latest first, each with its appeals"
              captionHidden
              columns={campaignColumns}
              rows={found.campaigns}
              rowKey={(campaign) => campaign.id}
              empty={<Nothing>No campaigns match.</Nothing>}
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of campaigns"
            />
          </Panel>
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
