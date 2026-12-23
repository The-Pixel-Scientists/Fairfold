// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every record sent to the accounts package, or left out, with what the
// package last said about it.

import {
  DataTable,
  EmptyState,
  Link,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  Tag,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { accountsKinds, ledgerStatuses, recordShows, recordStatuses } from '../contracts/index.ts';
import type { AccountsRecord } from '../contracts/index.ts';
import { loadAccountsRecords } from './loaders.ts';
import { None, PaymentsScreen } from './owed-parts.tsx';
import { ACCOUNTS_PATH, accountsRecordPath, PAYMENTS_PATH } from './paths.ts';
import { count, formatDate, ledgerTones, pounds, recordTones } from './words.ts';

const TITLE = 'Records sent';

const columns: readonly Column<AccountsRecord>[] = [
  {
    key: 'number',
    header: 'Record',
    rowHeader: true,
    cell: (record) => (
      <span className="block min-w-48 whitespace-normal">
        <Link to={accountsRecordPath(record.id)}>{record.number}</Link>
        <span className="block text-sm font-normal text-muted">
          {accountsKinds[record.kind]}, {record.detail}
        </span>
      </span>
    ),
  },
  {
    key: 'party',
    header: 'Who',
    cell: (record) => (
      <span className="block min-w-40 whitespace-normal">
        {record.partyName ?? <None words="Unknown" />}
      </span>
    ),
  },
  { key: 'dated', header: 'Dated', cell: (record) => formatDate(record.dated) },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (record) => pounds(record.amountMinor, record.currency),
  },
  {
    key: 'status',
    header: 'Where it stands',
    cell: (record) => (
      <span className="flex flex-wrap gap-1">
        {record.ledgerStatus === null ? (
          <Tag tone={recordTones[record.status]}>{recordStatuses[record.status]}</Tag>
        ) : (
          <Tag tone={ledgerTones[record.ledgerStatus]}>{ledgerStatuses[record.ledgerStatus]}</Tag>
        )}
        {record.difference !== null && <Tag tone="warning">Different</Tag>}
      </span>
    ),
  },
];

export default function AccountsRecordsPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadAccountsRecords, list.key);
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="What went to your accounts package, what it refused and what was left out, newest first."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Your accounts package', to: ACCOUNTS_PATH },
          { label: TITLE },
        ]}
      />
      <WhenLoaded state={state} label="Loading the records" retry={retry}>
        {({ list: found }) =>
          found === null ? (
            <EmptyState title="No accounts package is linked">
              <p>
                <Link to={ACCOUNTS_PATH}>Link one first</Link>, and what you send shows here.
              </p>
            </EmptyState>
          ) : (
            <Panel title="Records">
              <PagedToolbar
                list={list}
                search="Number, name or programme"
                filters={[
                  {
                    name: 'show',
                    label: 'Show',
                    options: Object.entries(recordShows).map(([value, label]) => ({
                      value,
                      label,
                    })),
                  },
                  {
                    name: 'kind',
                    label: 'Kind',
                    options: [
                      { value: '', label: 'Any kind' },
                      ...Object.entries(accountsKinds).map(([value, label]) => ({ value, label })),
                    ],
                  },
                ]}
                found={count(found.total, 'record')}
              />
              <DataTable
                caption="Records sent to your accounts, newest first"
                captionHidden
                columns={columns}
                rows={found.records}
                rowKey={(record) => record.id}
                empty={
                  <p className="text-body text-muted">
                    {list.key === '' ? 'Nothing has been sent yet.' : 'Nothing matches.'}
                  </p>
                }
              />
              <Pager
                list={list}
                page={found.page}
                pageSize={found.pageSize}
                total={found.total}
                label="Pages of records"
              />
            </Panel>
          )
        }
      </WhenLoaded>
    </PaymentsScreen>
  );
}
