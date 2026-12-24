// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every record sent to the accounts package, or left out, with what the
// package last said about it.

import {
  Button,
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

import {
  accountsKinds,
  accountsPackages,
  ledgerStatuses,
  recordShows,
} from '../contracts/index.ts';
import type { AccountsRecord } from '../contracts/index.ts';
import { statusWords } from './accounts-parts.tsx';
import { loadAccountsRecords } from './loaders.ts';
import { None, PaymentsScreen } from './owed-parts.tsx';
import { ACCOUNTS_PATH, accountsFilePath, accountsRecordPath, PAYMENTS_PATH } from './paths.ts';
import { count, formatDate, ledgerTones, pounds, recordTones } from './words.ts';

const TITLE = 'Records sent';

/** What the filter calls these where they go in a file. */
const fileShows: Readonly<Record<string, string>> = {
  waiting: 'In a file, not marked as imported',
  sent: 'Imported',
};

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
          <Tag tone={recordTones[record.status]}>{statusWords(record)}</Tag>
        ) : (
          <Tag tone={ledgerTones[record.ledgerStatus]}>{ledgerStatuses[record.ledgerStatus]}</Tag>
        )}
        {record.difference !== null && <Tag tone="warning">Different</Tag>}
        {record.file !== null && (
          <Link to={accountsFilePath(record.file.id)} className="block w-full text-sm">
            File {record.file.number}
            <span className="sr-only">, with {record.number} in it</span>
          </Link>
        )}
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
        {({ overview, list: found }) => {
          const journals =
            overview.link !== null && accountsPackages[overview.link.package].journals;
          // The address names a file where someone came from its page.
          const inFile = list.value('file') !== '';
          return found === null ? (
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
                    // Nobody refuses a file, and what is in one is not on its way.
                    options: Object.entries(recordShows)
                      .filter(([value]) => !journals || value !== 'failed')
                      .map(([value, label]) => ({
                        value,
                        label: journals ? (fileShows[value] ?? label) : label,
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
                found={`${count(found.total, 'record')}${inFile ? ' in this file' : ''}`}
              >
                {inFile && (
                  <Button
                    onClick={() => {
                      list.change({ file: '' });
                    }}
                  >
                    Show every file
                  </Button>
                )}
              </PagedToolbar>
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
          );
        }}
      </WhenLoaded>
    </PaymentsScreen>
  );
}
