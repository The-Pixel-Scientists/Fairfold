// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One record in the accounts package: what was sent, where it stands there
// and, when it was refused or the two disagree, what to do about it.

import {
  Button,
  formatTime,
  Link,
  LongText,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  SummaryList,
  Tag,
  useAction,
  useCan,
  useLoad,
  useNavigate,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import {
  accountsDifferences,
  accountsKinds,
  isJournalKind,
  accountsPackages,
  accountsProblems,
  ledgerStatuses,
  recordBankReference,
} from '../contracts/index.ts';
import type { AccountsRecordDetail } from '../contracts/index.ts';
import { LineTable, statusWords, useWatch } from './accounts-parts.tsx';
import {
  loadAccountsRecord,
  loadAccountsRecordHistory,
  putBackRecord,
  putRightRecord,
  retryRecord,
} from './loaders.ts';
import { PaymentsScreen, SourceLink, useParam } from './owed-parts.tsx';
import {
  ACCOUNTS_PATH,
  ACCOUNTS_RECORDS_PATH,
  accountsFilePath,
  accountsRecordPath,
  PAYMENTS_PATH,
} from './paths.ts';
import { formatDate, ledgerTones, pounds, recordTones } from './words.ts';

function Problem({ record }: { record: AccountsRecordDetail }) {
  if (record.status !== 'failed' || record.problem === null) return null;
  return (
    <Notice tone="danger" title={`${accountsPackages[record.package].label} did not take this`}>
      <p>{accountsProblems[record.problem]}</p>
      {record.problemDetail !== null && <p className="mt-1">It said: {record.problemDetail}</p>}
    </Notice>
  );
}

type Sums = NonNullable<AccountsRecordDetail['change']>['was'];

/** What was sent for some income beside what it comes to now, a line for each part that changed. */
function Change({ change: { was, now } }: { change: NonNullable<AccountsRecordDetail['change']> }) {
  const funds = new Map([...was.funds, ...now.funds].map((fund) => [fund.id, fund.name]));
  const minorIn = (sums: Sums, id: string | null) =>
    sums.funds.find((fund) => fund.id === id)?.amountMinor ?? 0;
  const money = (sums: Sums, id: string | null) => {
    const minor = minorIn(sums, id);
    return minor === 0 ? 'nothing' : pounds(minor, sums.currency);
  };
  return (
    <ul className="list-disc pl-5">
      {was.dated !== now.dated && (
        <li>
          Date: was {formatDate(was.dated)}, now {formatDate(now.dated)}
        </li>
      )}
      {[...funds]
        .filter(([id]) => was.currency !== now.currency || minorIn(was, id) !== minorIn(now, id))
        .map(([id, name]) => (
          <li key={id ?? 'none'}>
            {id === null ? 'No fund chosen' : (name ?? 'A fund')}: was {money(was, id)}, now{' '}
            {money(now, id)}
          </li>
        ))}
    </ul>
  );
}

function RecordDetail({ loaded }: { loaded: AccountsRecordDetail }) {
  const [record, setRecord] = useState(loaded);
  const [saves, setSaves] = useState(0);
  const canSend = useCan('finance.accounts.send');
  const navigate = useNavigate();
  const action = useAction();
  const { id } = record;
  useRecordTitle(record.number);
  const again = useCallback(async () => {
    setRecord(await loadAccountsRecord(id));
  }, [id]);
  const { file } = record;
  const bankReference = recordBankReference(record);
  useWatch(record.status === 'waiting' && file === null, again);
  const history = useCallback(
    (query: RecordHistoryQuery) => loadAccountsRecordHistory(id, query),
    [id],
  );
  const { label, journals, codes } = accountsPackages[record.package];
  // Nothing says how a journal was put right, or what a changed record now
  // comes to. The rest go once the package says the record was voided there.
  const canPutRight =
    canSend &&
    record.difference !== 'voided_there' &&
    (journals || record.difference === 'changed_here' || record.difference === 'back_here');
  return (
    <>
      <PageHeader
        title={`${accountsKinds[record.kind]} of ${pounds(record.amountMinor, record.currency)}`}
        eyebrow={<Tag tone={recordTones[record.status]}>{statusWords(record)}</Tag>}
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Your accounts package', to: ACCOUNTS_PATH },
          { label: 'Records sent', to: ACCOUNTS_RECORDS_PATH },
          { label: record.number },
        ]}
        actions={
          <>
            {canSend && record.status === 'failed' && (
              <Button
                variant="primary"
                onClick={() =>
                  void action.run(
                    () => retryRecord(id),
                    (next) => {
                      setRecord(next);
                      setSaves((n) => n + 1);
                      return 'On its way again, with the accounts it goes to now.';
                    },
                  )
                }
              >
                Try again
              </Button>
            )}
            {canSend && (record.status === 'failed' || record.status === 'left_out') && (
              <Button
                onClick={() =>
                  void action.run(
                    async () => {
                      await putBackRecord(id);
                      navigate(ACCOUNTS_PATH);
                    },
                    () => 'Put back.',
                  )
                }
              >
                Put it back on the list
              </Button>
            )}
          </>
        }
      />
      {action.said}
      <Problem record={record} />
      {record.difference !== null && (
        <Notice
          tone="warning"
          title="Fairfold and your accounts disagree"
          action={
            canPutRight && (
              <Button
                onClick={() =>
                  void action.run(
                    () => putRightRecord(id),
                    (next) => {
                      setRecord(next);
                      setSaves((n) => n + 1);
                      return 'Marked as put right.';
                    },
                  )
                }
              >
                It has been put right
              </Button>
            )
          }
        >
          {accountsDifferences[record.difference]}
          {record.change !== null && <Change change={record.change} />}
        </Notice>
      )}
      <Panel title="What it is">
        <SummaryList
          items={[
            { term: 'Number', value: record.number },
            ...(bankReference === null
              ? []
              : [{ term: 'Reference at the bank', value: bankReference }]),
            { term: 'Who', value: record.partyName ?? 'Unknown' },
            {
              term: 'For',
              value:
                record.path === null ? (
                  record.detail
                ) : (
                  <SourceLink to={record.path}>{record.detail}</SourceLink>
                ),
            },
            { term: 'Dated', value: formatDate(record.dated) },
            ...(record.dueOn === null ? [] : [{ term: 'Due', value: formatDate(record.dueOn) }]),
            ...(record.settles === null
              ? []
              : [
                  {
                    term: 'Settles',
                    value: (
                      <Link to={accountsRecordPath(record.settles.id)}>
                        {record.settles.number}
                      </Link>
                    ),
                  },
                ]),
            ...(record.settledBy.length === 0
              ? []
              : [
                  {
                    term: 'Settled by',
                    value: (
                      <ul>
                        {record.settledBy.map((each) => (
                          <li key={each.id}>
                            <Link to={accountsRecordPath(each.id)}>{each.number}</Link>{' '}
                            <span className="text-muted">{formatDate(each.dated)}</span>
                          </li>
                        ))}
                      </ul>
                    ),
                  },
                ]),
            ...(record.status === 'left_out'
              ? [{ term: 'Why it was left out', value: <LongText>{record.reason}</LongText> }]
              : []),
          ]}
        />
      </Panel>
      {record.status !== 'left_out' && (
        <Panel title={file === null ? `In ${label}` : 'In your accounts'}>
          {file === null ? (
            <SummaryList
              items={[
                {
                  term: 'Sent',
                  value:
                    record.sentAt === null
                      ? 'Not yet'
                      : `${formatTime(record.sentAt)}${record.sentBy === null ? '' : ` by ${record.sentBy}`}`,
                },
                {
                  term: `What ${label} says`,
                  value:
                    record.ledgerStatus === null ? (
                      'Not read yet'
                    ) : (
                      <>
                        <Tag tone={ledgerTones[record.ledgerStatus]}>
                          {ledgerStatuses[record.ledgerStatus]}
                        </Tag>
                        {record.ledgerPaidOn !== null && ` on ${formatDate(record.ledgerPaidOn)}`}
                        {record.checkedAt !== null && (
                          <span className="block text-sm text-muted">
                            Read {formatTime(record.checkedAt)}
                          </span>
                        )}
                      </>
                    ),
                },
                ...(record.putRightAt === null
                  ? []
                  : [{ term: 'Marked as put right', value: formatTime(record.putRightAt) }]),
                ...(record.link === null
                  ? []
                  : [
                      {
                        term: 'Open it',
                        value: (
                          <a
                            href={record.link}
                            target="_blank"
                            rel="noreferrer"
                            className="text-link underline"
                          >
                            {record.number} in {label}
                            <span className="sr-only"> (opens in a new tab)</span>
                          </a>
                        ),
                      },
                    ]),
              ]}
            />
          ) : (
            <SummaryList
              items={[
                {
                  term: 'File',
                  value: <Link to={accountsFilePath(file.id)}>File {file.number}</Link>,
                },
                {
                  term: 'Marked as imported',
                  value:
                    record.sentAt === null
                      ? 'Not yet'
                      : `${formatTime(record.sentAt)}${record.sentBy === null ? '' : ` by ${record.sentBy}`}`,
                },
                ...(record.putRightAt === null
                  ? []
                  : [{ term: 'Marked as put right', value: formatTime(record.putRightAt) }]),
              ]}
            />
          )}
          <LineTable
            lines={record.lines}
            currency={record.currency}
            journal={journals || isJournalKind(record.kind)}
            codes={codes}
          />
        </Panel>
      )}
      <RecordHistory key={saves} load={history} what="this record" currency={record.currency} />
    </>
  );
}

export default function AccountsRecordPage() {
  const recordId = useParam('recordId');
  const { state, retry } = useLoad(loadAccountsRecord, recordId);
  return (
    <PaymentsScreen title="Record in your accounts">
      <WhenLoaded state={state} label="Loading this record" retry={retry}>
        {(loaded) => <RecordDetail key={loaded.id} loaded={loaded} />}
      </WhenLoaded>
    </PaymentsScreen>
  );
}
