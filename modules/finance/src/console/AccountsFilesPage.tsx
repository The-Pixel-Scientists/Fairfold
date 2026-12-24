// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The files made for the accounts package to import (ADR 0088), newest
// first. One nobody has said was imported stands out, because what is in it
// may not be in the accounts.

import {
  DataTable,
  formatTime,
  Link,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  Tag,
  useCan,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { accountsFileStatuses } from '../contracts/index.ts';
import type { AccountsFile } from '../contracts/index.ts';
import { NoFile } from './accounts-parts.tsx';
import { loadAccountsFiles } from './loaders.ts';
import { None, PaymentsScreen } from './owed-parts.tsx';
import { ACCOUNTS_PATH, accountsFilePath, PAYMENTS_PATH } from './paths.ts';
import { count, fileTones, formatDate, pounds } from './words.ts';

const TITLE = 'Files for your accounts';

const columns: readonly Column<AccountsFile>[] = [
  {
    key: 'number',
    header: 'File',
    rowHeader: true,
    cell: (file) => <Link to={accountsFilePath(file.id)}>File {file.number}</Link>,
  },
  {
    key: 'status',
    header: 'Where it stands',
    cell: (file) => <Tag tone={fileTones[file.status]}>{accountsFileStatuses[file.status]}</Tag>,
  },
  { key: 'records', header: 'Records', align: 'end', cell: (file) => file.records },
  {
    key: 'total',
    header: 'Comes to',
    align: 'end',
    cell: (file) => pounds(file.totalMinor, file.currency),
  },
  {
    key: 'dated',
    header: 'Dated',
    cell: (file) => (
      <span className="block min-w-40 whitespace-normal">
        {formatDate(file.firstOn)}
        {file.lastOn !== file.firstOn && ` to ${formatDate(file.lastOn)}`}
      </span>
    ),
  },
  {
    key: 'made',
    header: 'Made',
    cell: (file) => (
      <span className="block min-w-40 whitespace-normal">
        {formatTime(file.madeAt)}
        <span className="block text-sm text-muted">{file.madeBy ?? <None words="Unknown" />}</span>
      </span>
    ),
  },
];

export default function AccountsFilesPage() {
  const list = usePagedList();
  const canSend = useCan('finance.accounts.send');
  const { state, retry } = useLoad(loadAccountsFiles, list.key);
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Every file made for your accounts package to import, newest first."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Your accounts package', to: ACCOUNTS_PATH },
          { label: TITLE },
        ]}
      />
      <WhenLoaded state={state} label="Loading the files" retry={retry}>
        {({ list: found }) =>
          found === null ? (
            <NoFile />
          ) : (
            <Panel title="Files">
              <PagedToolbar list={list} found={count(found.total, 'file')} />
              <DataTable
                caption="Files made for your accounts, newest first"
                captionHidden
                columns={columns}
                rows={found.files}
                rowKey={(file) => file.id}
                empty={
                  <p className="text-body text-muted">
                    No file has been made yet.{' '}
                    {canSend ? (
                      <Link to={ACCOUNTS_PATH}>Make one from what is ready</Link>
                    ) : (
                      'Someone who sends records to your accounts can make one'
                    )}
                    .
                  </p>
                }
              />
              <Pager
                list={list}
                page={found.page}
                pageSize={found.pageSize}
                total={found.total}
                label="Pages of files"
              />
            </Panel>
          )
        }
      </WhenLoaded>
    </PaymentsScreen>
  );
}
