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

import { purchaseShowLabels, purchaseShows } from '../contracts/index.ts';
import { loadPurchases } from './loaders.ts';
import { ActivitiesScreen } from './parts.tsx';
import { ACTIVITIES_PATH, BUYING_PATH, CONTRACTS_PATH, NEW_PURCHASE_PATH } from './paths.ts';
import { purchaseColumns } from './tables.tsx';
import { count } from './words.ts';

const TITLE = 'Buying';

/** Everything projects are buying, and where each purchase has got to. */
export default function BuyingPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadPurchases, list.key);
  const canBuy = useCan('dca.buying.manage');
  return (
    <ActivitiesScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[{ label: 'Activities', to: ACTIVITIES_PATH }, { label: TITLE }]}
        description="What projects need to buy, the quotes that came in and the supplier chosen. Your buying rules say how many quotes an amount needs and whether someone else approves it."
        actions={
          <>
            <LinkButton to={CONTRACTS_PATH}>Contracts</LinkButton>
            {canBuy && (
              <LinkButton to={NEW_PURCHASE_PATH} variant="primary">
                Buy something
              </LinkButton>
            )}
          </>
        }
      />
      <WhenLoaded state={state} label="Loading purchases" retry={retry}>
        {(found) => (
          <Panel title="Purchases">
            <PagedToolbar
              list={list}
              search="What is bought, project or supplier"
              filters={[
                {
                  name: 'show',
                  label: 'Show',
                  options: purchaseShows.map((show) => ({
                    value: show,
                    label: purchaseShowLabels[show],
                  })),
                },
              ]}
              found={`${count(found.total, 'purchase')}${
                list.value('project') === '' ? '' : ' on one project'
              }`}
            >
              {list.value('project') !== '' && (
                <LinkButton to={BUYING_PATH}>Every project</LinkButton>
              )}
            </PagedToolbar>
            <DataTable
              caption="Purchases, newest first"
              captionHidden
              columns={purchaseColumns()}
              rows={found.purchases}
              rowKey={(purchase) => purchase.id}
              empty={<Nothing>No purchases match.</Nothing>}
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of purchases"
            />
          </Panel>
        )}
      </WhenLoaded>
    </ActivitiesScreen>
  );
}
