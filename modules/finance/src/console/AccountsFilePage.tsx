// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One file made for the accounts package: what is in it, its first lines as
// they will be written, and what happens next. A member downloads it,
// imports it and says so, or takes it back so that everything in it is
// ready again.

import {
  Button,
  ConfirmButton,
  DataTable,
  formatTime,
  Link,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tag,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { formatNumber } from '@pixel-scientists/domain/platform';
import { useCallback, useState } from 'react';

import { accountsFileStatuses, accountsKinds } from '../contracts/index.ts';
import type { AccountsFileDetail } from '../contracts/index.ts';
import { FileRows } from './accounts-parts.tsx';
import { saveText } from './download.ts';
import {
  loadAccountsFile,
  loadAccountsFileHistory,
  loadAccountsFileText,
  markFileImported,
  markFileNotImported,
  takeBackFile,
} from './loaders.ts';
import { LinkButton, PaymentsScreen, useParam } from './owed-parts.tsx';
import {
  ACCOUNTS_FILES_PATH,
  ACCOUNTS_LAYOUT_PATH,
  ACCOUNTS_PATH,
  accountsFileRecordsPath,
  PAYMENTS_PATH,
} from './paths.ts';
import { count, fileTones, formatDate, pounds } from './words.ts';

function FileDetail({ loaded }: { loaded: AccountsFileDetail }) {
  const [file, setFile] = useState(loaded);
  const [saves, setSaves] = useState(0);
  const canSend = useCan('finance.accounts.send');
  const action = useAction();
  const { id, status } = file;
  const name = `File ${String(file.number)}`;
  useRecordTitle(name);
  const history = useCallback(
    (query: RecordHistoryQuery) => loadAccountsFileHistory(id, query),
    [id],
  );
  const changed = (next: AccountsFileDetail) => {
    setFile(next);
    setSaves((n) => n + 1);
  };
  const by = file.settledBy === null ? '' : ` by ${file.settledBy}`;
  return (
    <>
      <PageHeader
        title={name}
        eyebrow={<Tag tone={fileTones[status]}>{accountsFileStatuses[status]}</Tag>}
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Your accounts package', to: ACCOUNTS_PATH },
          { label: 'Files for your accounts', to: ACCOUNTS_FILES_PATH },
          { label: name },
        ]}
        actions={
          canSend &&
          status !== 'taken_back' && (
            <>
              <Button
                variant={status === 'made' ? 'primary' : 'secondary'}
                onClick={() =>
                  void action.run(
                    () => loadAccountsFileText(id),
                    ({ filename, text }) => {
                      saveText(
                        filename,
                        text,
                        filename.endsWith('.csv')
                          ? 'text/csv;charset=utf-8'
                          : 'text/plain;charset=utf-8',
                      );
                      setSaves((n) => n + 1);
                      return `${filename} downloaded.`;
                    },
                  )
                }
              >
                Download {file.filename}
              </Button>
              {status === 'made' ? (
                <>
                  <Button
                    onClick={() =>
                      void action.run(
                        () => markFileImported(id),
                        (next) => {
                          changed(next);
                          return `Marked as imported. ${count(next.records, 'record')} now count as in your accounts.`;
                        },
                      )
                    }
                  >
                    It has been imported
                  </Button>
                  <ConfirmButton
                    label="Take it back"
                    title={`Take back ${name.toLowerCase()}?`}
                    detail="Everything in it is ready again, to go in another file or be left out. Only do this if none of it went into your accounts, or it will be there twice."
                    submit="Take it back"
                    action={() => takeBackFile(id)}
                    onDone={(next) => {
                      changed(next);
                      action.say('Taken back. Everything in it is ready again.');
                    }}
                  />
                </>
              ) : (
                <ConfirmButton
                  label="It was not imported"
                  title={`Was ${name.toLowerCase()} not imported?`}
                  detail="It goes back to waiting for you to import it. You can take it back after that."
                  submit="It was not imported"
                  tone="primary"
                  variant="secondary"
                  action={() => markFileNotImported(id)}
                  onDone={(next) => {
                    changed(next);
                    action.say('No longer marked as imported.');
                  }}
                />
              )}
            </>
          )
        }
      />
      {action.said}
      {status === 'made' && (
        <Notice tone="info" title="Import this into your accounts, then say so here">
          Until you do, what is in it is in no other file and does not count as in your accounts.
        </Notice>
      )}
      {file.unnamed > 0 && (
        <Notice
          tone="warning"
          title={`${count(file.unnamed, 'record')} in it ${file.unnamed === 1 ? 'names' : 'name'} nobody`}
        >
          Whoever {file.unnamed === 1 ? 'it was' : 'they were'} paid to has been erased since. The
          amounts and codes are all there.
        </Notice>
      )}
      <Stats
        label={status === 'taken_back' ? 'What it held' : 'What it holds'}
        items={[
          { label: 'Records', value: formatNumber(file.records) },
          {
            label: 'Debits, and credits',
            value: pounds(file.totalMinor, file.currency),
            detail: 'The two come to the same',
          },
          ...(status === 'taken_back' ? [] : [{ label: 'Lines', value: formatNumber(file.lines) }]),
        ]}
      />
      <Panel
        title={status === 'taken_back' ? 'What was in it' : 'What is in it'}
        actions={
          status !== 'taken_back' && (
            <LinkButton to={accountsFileRecordsPath(id)}>See each record</LinkButton>
          )
        }
      >
        <SummaryList
          items={[
            {
              term: 'Dated',
              value:
                file.firstOn === file.lastOn
                  ? formatDate(file.firstOn)
                  : `${formatDate(file.firstOn)} to ${formatDate(file.lastOn)}`,
            },
            {
              term: 'Made',
              value: `${formatTime(file.madeAt)}${file.madeBy === null ? '' : ` by ${file.madeBy}`}`,
            },
            ...(file.settledAt === null
              ? []
              : [
                  {
                    term: status === 'imported' ? 'Marked as imported' : 'Taken back',
                    value: `${formatTime(file.settledAt)}${by}`,
                  },
                ]),
          ]}
        />
        {file.kinds.length > 0 && (
          <DataTable
            caption="Records in it, by kind"
            captionHidden
            columns={[
              {
                key: 'kind',
                header: 'Kind',
                rowHeader: true,
                cell: ({ kind }) => accountsKinds[kind],
              },
              {
                key: 'records',
                header: 'Records',
                align: 'end',
                cell: ({ records }) => formatNumber(records),
              },
              {
                key: 'total',
                header: 'Comes to',
                align: 'end',
                cell: ({ totalMinor }) => pounds(totalMinor, file.currency),
              },
            ]}
            rows={file.kinds}
            rowKey={({ kind }) => kind}
          />
        )}
      </Panel>
      {status !== 'taken_back' && (
        <Panel title="How it is laid out">
          <p className="text-body text-muted">
            {file.lines > file.rows.length
              ? `The first ${String(file.rows.length)} of its ${formatNumber(file.lines)} lines.`
              : 'Every line of it.'}{' '}
            If your package refuses it, change the{' '}
            <Link to={ACCOUNTS_LAYOUT_PATH}>layout of the file</Link> and download it again. What is
            in it stays the same.
          </p>
          <FileRows
            caption={`The first lines of ${name.toLowerCase()}`}
            headings={file.headings}
            rows={file.rows}
          />
        </Panel>
      )}
      <RecordHistory key={saves} load={history} what="this file" currency={file.currency} />
    </>
  );
}

export default function AccountsFilePage() {
  const fileId = useParam('fileId');
  const { state, retry } = useLoad(loadAccountsFile, fileId);
  return (
    <PaymentsScreen title="File for your accounts">
      <WhenLoaded state={state} label="Loading this file" retry={retry}>
        {(loaded) => <FileDetail key={loaded.id} loaded={loaded} />}
      </WhenLoaded>
    </PaymentsScreen>
  );
}
