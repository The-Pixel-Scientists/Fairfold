// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ChartPanel,
  DataTable,
  HorizontalBars,
  Link,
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

import { askShowLabels, askShows } from '../contracts/index.ts';
import type { AskList, StageTotal } from '../contracts/index.ts';
import { loadAsks } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import { FUNDRAISING_PATH, ASKS_PATH, NEW_ASK_PATH, withQuery } from './paths.ts';
import { askColumns } from './tables.tsx';
import { count, money, personName } from './words.ts';

const TITLE = 'Pipeline';

/** What is asked for at each stage, and how much of it is likely. */
function Stages({ stages, currency }: Pick<AskList, 'stages' | 'currency'>) {
  const open = stages.filter(({ asks }) => asks > 0);
  if (open.length === 0) return null;
  const sum = (of: (stage: StageTotal) => number) =>
    open.reduce((total, stage) => total + of(stage), 0);
  const amountMinor = sum((stage) => stage.amountMinor);
  const likelyMinor = sum((stage) => stage.likelyMinor);
  return (
    <ChartPanel
      title="Asked for at each stage"
      takeaway={`${money(amountMinor, currency)} asked for and not decided. Allowing for how likely each one is, plan on ${money(likelyMinor, currency)}.`}
      footnote="Open asks in your own currency."
      numbers={
        <DataTable
          caption="Open asks at each stage"
          captionHidden
          columns={[
            {
              key: 'stage',
              header: 'Stage',
              rowHeader: true,
              cell: ({ stage }) => (
                <Link to={withQuery(ASKS_PATH, { stage: stage.key })}>{stage.label}</Link>
              ),
            },
            { key: 'asks', header: 'Asks', align: 'end', cell: ({ asks }) => String(asks) },
            {
              key: 'amount',
              header: 'Asked for',
              align: 'end',
              cell: (row) => money(row.amountMinor, currency),
            },
            {
              key: 'likely',
              header: 'Likely',
              align: 'end',
              cell: (row) => money(row.likelyMinor, currency),
            },
          ]}
          rows={open}
          rowKey={({ stage }) => stage.key}
        />
      }
    >
      <HorizontalBars
        series={[
          { name: 'Asked for', fill: 'fill-edge' },
          { name: 'Likely', fill: 'fill-accent' },
        ]}
        max={Math.max(1, ...open.map((stage) => stage.amountMinor))}
        rows={open.map(({ stage, asks, ...totals }) => ({
          key: stage.key,
          label: stage.label,
          note: count(asks, 'ask'),
          values: [
            { value: totals.amountMinor, text: money(totals.amountMinor, currency) },
            { value: totals.likelyMinor, text: money(totals.likelyMinor, currency) },
          ],
        }))}
      />
    </ChartPanel>
  );
}

/** Money asked of trusts, companies and major donors, from first idea to a yes or a no. */
export default function AsksPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadAsks, list.key);
  const canPlan = useCan('fundraising.campaigns.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="What you are asking trusts, companies and major donors for, and who is looking after each one."
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
        actions={
          canPlan && (
            <LinkButton to={NEW_ASK_PATH} variant="primary">
              Add an ask
            </LinkButton>
          )
        }
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading the pipeline" retry={retry}>
        {({ list: found, settings, choices }) => (
          <>
            <Stages stages={found.stages} currency={found.currency} />
            <Panel title="Asks found">
              <PagedToolbar
                list={list}
                search="Ask or supporter"
                filters={[
                  {
                    name: 'show',
                    label: 'Show',
                    options: askShows.map((show) => ({ value: show, label: askShowLabels[show] })),
                  },
                  {
                    name: 'stage',
                    label: 'Stage',
                    options: [
                      { value: '', label: 'Any stage' },
                      ...settings.words.askStages.map((word) => ({
                        value: word.key,
                        label: word.label,
                      })),
                    ],
                  },
                  {
                    name: 'kind',
                    label: 'Kind',
                    options: [
                      { value: '', label: 'Any kind' },
                      ...settings.words.askKinds.map((word) => ({
                        value: word.key,
                        label: word.label,
                      })),
                    ],
                  },
                  {
                    name: 'owner',
                    label: 'Looked after by',
                    options: [
                      { value: '', label: 'Anyone' },
                      ...choices.staff.map((each) => ({
                        value: each.membershipId,
                        label: personName(each),
                      })),
                    ],
                  },
                ]}
                found={count(found.total, 'ask')}
              />
              <DataTable
                caption="Asks, the soonest to need something first"
                captionHidden
                columns={askColumns()}
                rows={found.asks}
                rowKey={(ask) => ask.id}
                empty={<Nothing>No asks match.</Nothing>}
              />
              <Pager
                list={list}
                page={found.page}
                pageSize={found.pageSize}
                total={found.total}
                label="Pages of asks"
              />
            </Panel>
          </>
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
