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

import {
  promiseKindLabels,
  promiseKinds,
  promiseShowLabels,
  promiseShows,
} from '../contracts/index.ts';
import type { PromiseList } from '../contracts/index.ts';
import { loadPromises } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import { FUNDRAISING_PATH, NEW_PROMISE_PATH } from './paths.ts';
import { promiseColumns } from './tables.tsx';
import { count, sums } from './words.ts';

const TITLE = 'Regular gifts and pledges';

function foundWords({ total, yearly, missed }: PromiseList): string {
  const [year, late] = [sums(yearly), sums(missed)];
  return [
    count(total, 'promise'),
    ...(year === null ? [] : [`regular gifts worth ${year} a year`]),
    ...(late === null ? [] : [`${late} missed`]),
  ].join(', ');
}

/** What people said they would give, and what has not come in. */
export default function PromisesPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadPromises, list.key);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="What people said they would give, set against what came in. No money is taken from here."
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
        actions={
          canGive && (
            <LinkButton to={NEW_PROMISE_PATH} variant="primary">
              Record a promise
            </LinkButton>
          )
        }
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading regular gifts and pledges" retry={retry}>
        {(found) => (
          <Panel title="Promises found">
            <PagedToolbar
              list={list}
              search="Donor"
              filters={[
                {
                  name: 'show',
                  label: 'Show',
                  options: promiseShows.map((show) => ({
                    value: show,
                    label: promiseShowLabels[show],
                  })),
                },
                {
                  name: 'kind',
                  label: 'Kind',
                  options: [
                    { value: '', label: 'Both kinds' },
                    ...promiseKinds.map((kind) => ({
                      value: kind,
                      label: promiseKindLabels[kind],
                    })),
                  ],
                },
              ]}
              found={foundWords(found)}
            />
            <DataTable
              caption="Regular gifts and pledges"
              captionHidden
              columns={promiseColumns()}
              rows={found.promises}
              rowKey={(promise) => promise.id}
              empty={<Nothing>No promises match.</Nothing>}
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of promises"
            />
          </Panel>
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
