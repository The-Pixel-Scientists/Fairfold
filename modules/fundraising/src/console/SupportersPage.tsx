// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  DownloadList,
  LinkButton,
  None,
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
import type { Column } from '@pixel-scientists/ui';

import {
  MAX_LIST_ROWS,
  supporterShowLabels,
  supporterShows,
  supporterSortLabels,
  supporterSorts,
} from '../contracts/index.ts';
import type { SupporterRow } from '../contracts/index.ts';
import { supportersCsv } from './lists-csv.ts';
import { loadEverySupporter, loadSupporters } from './loaders.ts';
import { FundraisingScreen, FundraisingSections, SupporterLink } from './parts.tsx';
import { FUNDRAISING_PATH, NEW_GIFT_PATH } from './paths.ts';
import { count, formatDate, money } from './words.ts';

const TITLE = 'Supporters';

const columns = (currency: string): readonly Column<SupporterRow>[] => [
  {
    key: 'name',
    header: 'Supporter',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 wrap-anywhere whitespace-normal">
        <SupporterLink supporter={row.supporter} />
        <span className="block text-sm font-normal text-muted">
          {row.supporter.kind === 'person' ? 'Person' : 'Organisation'}
          {row.regular && ', gives regularly'}
        </span>
      </span>
    ),
  },
  {
    key: 'given',
    header: 'Given in all',
    align: 'end',
    cell: (row) => (
      <>
        {money(row.givenMinor, currency)}
        <span className="block text-sm text-muted">{count(row.gifts, 'gift')}</span>
      </>
    ),
  },
  {
    key: 'year',
    header: 'This year',
    align: 'end',
    cell: (row) => money(row.thisYearMinor, currency),
  },
  {
    key: 'last',
    header: 'Latest gift',
    cell: (row) =>
      row.lastGiftOn === null ? <None words="None yet" /> : formatDate(row.lastGiftOn),
  },
  {
    key: 'declared',
    header: 'Declaration',
    cell: (row) =>
      row.supporter.kind === 'organisation' ? (
        <None words="Does not apply" />
      ) : row.declared ? (
        'Yes'
      ) : (
        'No'
      ),
  },
  {
    key: 'email',
    header: 'May email appeals',
    cell: (row) =>
      row.mayEmail === null ? <None words="Not known" /> : row.mayEmail ? 'Yes' : 'No',
  },
];

/** Everyone who has given, promised or been asked. */
export default function SupportersPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadSupporters, list.key);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="The people and organisations on your shared record who have given, promised something or been asked."
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
        actions={
          canGive && (
            <LinkButton to={NEW_GIFT_PATH} variant="primary">
              Record a gift
            </LinkButton>
          )
        }
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading supporters" retry={retry}>
        {(found) => (
          <Panel title="Supporters found">
            <PagedToolbar
              list={list}
              search="Name"
              filters={[
                {
                  name: 'show',
                  label: 'Show',
                  options: supporterShows.map((show) => ({
                    value: show,
                    label: supporterShowLabels[show],
                  })),
                },
                {
                  name: 'sort',
                  label: 'Order by',
                  order: true,
                  options: supporterSorts.map((sort) => ({
                    value: sort,
                    label: supporterSortLabels[sort],
                  })),
                },
              ]}
              found={`${count(found.total, 'supporter')}, ${money(found.givenMinor, found.currency)} given in all`}
            >
              <DownloadList
                list="supporters"
                noun="supporters"
                total={found.total}
                max={MAX_LIST_ROWS}
                filters={{ show: list.value('show'), sort: list.value('sort') }}
                searched={list.value('q') !== ''}
                read={async () => supportersCsv(await loadEverySupporter(list.key))}
              />
            </PagedToolbar>
            <DataTable
              caption="Supporters, with what each has given"
              captionHidden
              columns={columns(found.currency)}
              rows={found.supporters}
              rowKey={(row) => row.supporter.id}
              empty={<Nothing>No supporters match.</Nothing>}
            />
            <Pager
              list={list}
              page={found.page}
              pageSize={found.pageSize}
              total={found.total}
              label="Pages of supporters"
            />
          </Panel>
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
