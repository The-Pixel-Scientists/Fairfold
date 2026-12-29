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

import { depositShows, depositStateLabels } from '../contracts/index.ts';
import { loadDeposits } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import { FUNDRAISING_PATH, PAY_IN_PATH } from './paths.ts';
import { depositColumns } from './payments/columns.tsx';
import { count } from './words.ts';

const TITLE = 'Money in the bank';

/** Each sum that reached the bank with several gifts in it, latest first. */
export default function BankPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadDeposits, list.key);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Payouts from payment services and giving sites, and cash and cheques you paid in. Each one matches a line on your bank statement."
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
        actions={
          canGive && (
            <LinkButton to={PAY_IN_PATH} variant="primary">
              Pay gifts in together
            </LinkButton>
          )
        }
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading what reached the bank" retry={retry}>
        {(found) => (
          <Panel title="Payouts and payings-in">
            <PagedToolbar
              list={list}
              filters={[
                {
                  name: 'show',
                  label: 'Show',
                  options: depositShows.map((show) => ({
                    value: show,
                    label: show === 'all' ? 'Everything' : depositStateLabels[show],
                  })),
                },
              ]}
              found={count(found.total, 'entry', 'entries')}
            />
            <DataTable
              caption="Money that reached the bank, latest first"
              captionHidden
              columns={depositColumns}
              rows={found.deposits}
              rowKey={(row) => row.id}
              empty={
                <Nothing>
                  {list.value('show') === '' || list.value('show') === 'all'
                    ? 'Nothing is here yet. A payout shows once a service has sent one, and cash and cheques once you pay them in.'
                    : 'Nothing matches.'}
                </Nothing>
              }
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of money in the bank"
            />
          </Panel>
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
