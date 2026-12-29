// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the organisation's accounts package (issue 389): setting it
// up, what is ready to send, and what needs someone. Nothing goes until a
// member sends it. For a package that takes a file, sending is making the
// file (ADR 0088).

import { addDays, currencyName, currencyOf, formatNumber } from '@pixel-scientists/domain/platform';
import {
  BulkActionBar,
  Button,
  Checkbox,
  DataTable,
  DateInput,
  Disclosure,
  EmptyState,
  ErrorSummary,
  FormDialog,
  FormField,
  formatTime,
  Input,
  Link,
  Notice,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  RadioGroup,
  Select,
  Stats,
  Tag,
  Textarea,
  useAction,
  useCan,
  useLoad,
  useNavigate,
  usePagedList,
  useStepUp,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import {
  accountsHolds,
  accountsKinds,
  isJournalKind,
  accountsLinkStatuses,
  accountsPackageKeys,
  accountsPackages,
  accountsProblems,
  accountsSteps,
  fileStarts,
  MAX_FILE_RECORDS,
  MAX_SEND,
  readyShows,
} from '../contracts/index.ts';
import type {
  AccountsFileInput,
  AccountsLink,
  AccountsLinkInput,
  AccountsOverview,
  AccountsPackageKey,
  FileStart,
  ReadyList,
  ReadyRecord,
} from '../contracts/index.ts';
import { ReturnAddress, SignIn, SignInAsField } from './accounts-sign-in.tsx';
import { LineList, useWatch } from './accounts-parts.tsx';
import {
  leaveOutRecords,
  linkAccounts,
  loadAccounts,
  loadReady,
  makeAccountsFile,
  refreshAccounts,
  sendRecords,
} from './loaders.ts';
import { LinkButton, None, PaymentsScreen, SourceLink, StepList } from './owed-parts.tsx';
import type { Step } from './owed-parts.tsx';
import {
  ACCOUNTS_CODES_PATH,
  ACCOUNTS_FILES_PATH,
  ACCOUNTS_LAYOUT_PATH,
  ACCOUNTS_PATH,
  accountsFilePath,
  ACCOUNTS_RECORDS_PATH,
  ACCOUNTS_SETTINGS_PATH,
  PAYMENTS_PATH,
} from './paths.ts';
import { PaymentsSections } from './PaymentsSections.tsx';
import { count, formatDate, linkTones, pounds, today } from './words.ts';

const TITLE = 'Your accounts package';

/** Sets up the link: the package, the credentials it gave and the day to start from. */
function Connect({
  overview,
  onLinked,
}: {
  overview: AccountsOverview;
  onLinked: (overview: AccountsOverview) => void;
}) {
  const offered = accountsPackageKeys.filter(
    (key) => overview.canKeepCredentials || !accountsPackages[key].credentials,
  );
  const [chosen, setChosen] = useState<AccountsPackageKey>(offered[0] ?? 'practice');
  const [accountName, setAccountName] = useState('');
  const [secret, setSecret] = useState('');
  const [signInAs, setSignInAs] = useState('');
  const [testCompany, setTestCompany] = useState(false);
  const { before } = overview;
  const [startOn, setStartOn] = useState<string | null>(
    before === null ? today() : addDays(before.lastDated, 1),
  );
  const [currency, setCurrency] = useState(overview.currencies[0] ?? 'GBP');
  const [layout, setLayout] = useState<FileStart>('plain');
  const stepUp = useStepUp();
  const words = accountsPackages[chosen];
  const input = (): AccountsLinkInput => {
    const start = { startOn: startOn ?? '' };
    switch (chosen) {
      case 'practice':
        return { package: chosen, ...start };
      case 'file':
        return { package: chosen, currency, layout, ...start };
      case 'xero':
        return { package: chosen, accountName, secret, ...start };
      case 'quickbooks':
        return { package: chosen, accountName, secret, testCompany, ...start };
      case 'intacct':
        return { package: chosen, accountName, secret, signInAs, currency, ...start };
    }
  };
  const fields = [
    'package',
    'accountName',
    'secret',
    'signInAs',
    'testCompany',
    'layout',
    'currency',
    'startOn',
  ];
  const form = useSubmit(fields, async () => {
    const linked = await stepUp.run(() => linkAccounts(input()));
    if (linked === null) return;
    setSecret('');
    onLinked(linked);
  });
  // What was wrong with another package's fields is no matter once this one is chosen.
  const shown = ['package', 'startOn', ...Object.keys(input())];
  const errors = form.errors.filter(({ fieldId }) => shown.includes(fieldId));
  return (
    <Panel title="Link your accounts package">
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
        <ErrorSummary key={form.attempt} errors={errors} />
        {!overview.canKeepCredentials && (
          <Notice tone="info" title="This server cannot link straight to an accounts package yet">
            It is not set up to keep a package's credentials. Whoever runs it needs to set the
            connections key first, and the admin guide says how. You can make files to import
            without it.
          </Notice>
        )}
        <RadioGroup
          id="package"
          legend="What to link to"
          name="package"
          value={chosen}
          error={form.errorFor('package')}
          onValueChange={(value) => {
            setChosen(value as AccountsPackageKey);
          }}
          options={offered.map((key) => ({
            value: key,
            label: accountsPackages[key].label,
            hint: accountsPackages[key].about,
          }))}
        />
        {words.credentials && (
          <Notice tone="info" title={`Try ${words.label} on a test company first`}>
            This link has been tested against a copy of how {words.label} answers, not yet against
            live accounts. Use a test company, or send one record and check it before the rest.
          </Notice>
        )}
        {words.signsIn && <ReturnAddress address={overview.returnTo} />}
        {words.credentials && (
          <>
            <FormField
              id="accountName"
              label={words.accountLabel}
              error={form.errorFor('accountName')}
            >
              <Input
                value={accountName}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  setAccountName(event.currentTarget.value);
                }}
              />
            </FormField>
            <FormField
              id="secret"
              label={words.secretLabel}
              hint="It is kept encrypted and never shown again."
              error={form.errorFor('secret')}
            >
              <Input
                type="password"
                value={secret}
                autoComplete="off"
                onChange={(event) => {
                  setSecret(event.currentTarget.value);
                }}
              />
            </FormField>
          </>
        )}
        {words.userLabel !== '' && (
          <SignInAsField
            value={signInAs}
            error={form.errorFor('signInAs')}
            onChange={setSignInAs}
          />
        )}
        {chosen === 'quickbooks' && (
          <Checkbox
            id="testCompany"
            label="This is one of Intuit's test companies"
            checked={testCompany}
            onCheckedChange={setTestCompany}
          />
        )}
        {chosen === 'file' && (
          <>
            <FormField
              id="layout"
              label="What you import it into"
              hint={`${fileStarts[layout].about} You can change every column afterwards.`}
              error={form.errorFor('layout')}
            >
              <Select
                value={layout}
                onChange={(event) => {
                  setLayout(event.currentTarget.value as FileStart);
                }}
              >
                {Object.entries(fileStarts).map(([value, { label }]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </FormField>
          </>
        )}
        {(chosen === 'file' || chosen === 'intacct') && (
          <FormField
            id="currency"
            label="Currency your accounts are kept in"
            error={form.errorFor('currency')}
          >
            <Select
              value={currency}
              onChange={(event) => {
                setCurrency(currencyOf(event.currentTarget.value));
              }}
            >
              {overview.currencies.map((code) => (
                <option key={code} value={code}>
                  {currencyName(code)}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        {before !== null && (
          <Notice tone="warning" title="Some of this is in your accounts already">
            {count(before.sent, 'record')} went to accounts you linked before, the last dated{' '}
            {formatDate(before.lastDated)}. A new link does not know about them. If these are the
            same accounts, or you moved those records across, start after that day. An earlier day
            offers them again, and they could be counted twice. Starting after that day also leaves
            out anything dated up to it that had not been sent, so add those to your accounts
            yourself.
          </Notice>
        )}
        <DateInput
          id="startOn"
          legend="Start from"
          hint={`Anything dated earlier is left alone, because it is already in your accounts.${
            before === null ? ' The first day of your financial year is a good place to start.' : ''
          }`}
          value={startOn ?? ''}
          error={form.errorFor('startOn')}
          onChange={setStartOn}
        />
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Link it
          </Button>
        </div>
      </form>
      {stepUp.dialog}
    </Panel>
  );
}

const keyOf = (record: ReadyRecord): string =>
  `${record.kind}/${record.sourceId}/${String(record.turn)}`;

const pickOf = ({ kind, sourceId, turn }: ReadyRecord) => ({ kind, sourceId, turn });

function LeaveOutDialog({
  records,
  onClose,
  onDone,
}: {
  records: readonly ReadyRecord[];
  onClose: () => void;
  onDone: (notice: string) => void;
}) {
  const [reason, setReason] = useState('');
  const form = useSubmit(['reason'], async () => {
    const { queued } = await leaveOutRecords(records.map(pickOf), reason);
    onDone(`${count(queued, 'record')} left out. You can put them back from the records sent.`);
  });
  return (
    <FormDialog
      title={`Leave out ${count(records.length, 'record')}`}
      description="For something that is in your accounts already, or does not belong there. It will not be offered again unless you put it back."
      submit="Leave out"
      form={form}
      onClose={onClose}
    >
      <FormField id="reason" label="Why" error={form.errorFor('reason')}>
        <Textarea
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

/** The accounts a record goes to, in short. One that settles an invoice or a bill goes to that. */
function goesTo({ kind, lines }: ReadyRecord): string {
  const accounts = lines.filter((line) => !line.bank);
  if (accounts.length === 0) return kind === 'payment' ? 'Against its bill' : 'Against its invoice';
  return [...new Set(accounts.map((line) => line.accountName ?? line.account))].join(', ');
}

const readyColumns = (journals: boolean): readonly Column<ReadyRecord>[] => [
  {
    key: 'what',
    header: 'Record',
    rowHeader: true,
    cell: (record) => (
      <span className="block min-w-44 whitespace-normal">
        {accountsKinds[record.kind]}
        {record.turn > 1 && (record.down ? ' (made smaller)' : ' (changed)')}
        <span className="block text-sm font-normal text-muted">
          {record.path === null ? (
            record.detail
          ) : (
            <SourceLink to={record.path}>
              {record.detail}
              <span className="sr-only">, {record.partyName}</span>
            </SourceLink>
          )}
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
    key: 'goes',
    header: 'Where it goes',
    cell: (record) =>
      record.holds.length > 0 ? (
        <span className="block max-w-96 min-w-56 text-sm whitespace-normal">
          <Tag tone="warning">Needs something first</Tag>{' '}
          {record.holds.map((hold) => accountsHolds[hold]).join(' ')}
        </span>
      ) : (
        <Disclosure
          label={
            <>
              {goesTo(record)}
              {record.uncoded && ' (no category)'}
            </>
          }
        >
          <LineList
            lines={record.lines}
            currency={record.currency}
            journal={journals || isJournalKind(record.kind)}
          />
        </Disclosure>
      ),
  },
];

/** Makes one file of everything ready up to a day, then opens it. */
function MakeFile({
  waiting,
  onMake,
}: {
  /** How many records are ready. */
  waiting: number;
  onMake: (input: AccountsFileInput) => Promise<void>;
}) {
  const [upTo, setUpTo] = useState<string | null>(today());
  const form = useSubmit(['upTo'], () => onMake({ upTo: upTo ?? '', records: null }));
  return (
    <Panel title="Make a file">
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <DateInput
          id="upTo"
          legend="Include everything ready that is dated up to"
          hint={`The end of last month suits most people.${
            waiting > MAX_FILE_RECORDS
              ? ` A file holds ${formatNumber(MAX_FILE_RECORDS)} records at most, the oldest first, so make another for the rest.`
              : ''
          }`}
          value={upTo ?? ''}
          error={form.errorFor('upTo')}
          onChange={setUpTo}
        />
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Make the file
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** What stands in Fairfold and is not in the accounts yet, to send or leave out. */
function Ready({
  list: found,
  byFile,
  journals,
  onMake,
  canSend,
  action,
  onSent,
}: {
  list: ReadyList;
  /** Whether they go in a file. */
  byFile: boolean;
  /** Whether they go as journals. */
  journals: boolean;
  onMake: (input: AccountsFileInput) => Promise<void>;
  canSend: boolean;
  action: Action;
  onSent: () => Promise<void>;
}) {
  const list = usePagedList();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [leaving, setLeaving] = useState(false);
  const picked = found.records.filter((record) => selected.has(keyOf(record)));
  const sendable = picked.filter((record) => record.holds.length === 0);
  return (
    <Panel title={byFile ? 'Ready for a file' : 'Ready to send'}>
      <PagedToolbar
        list={list}
        search="Name or programme"
        filters={[
          {
            name: 'show',
            label: 'Show',
            options: Object.entries(readyShows).map(([value, label]) => ({ value, label })),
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
      {action.said}
      {canSend && found.records.length > 0 && (
        <BulkActionBar
          count={picked.length}
          noun={{ one: 'record', other: 'records' }}
          onClear={() => {
            setSelected(new Set());
          }}
        >
          <Button
            variant="primary"
            disabled={sendable.length === 0 || sendable.length > MAX_SEND}
            onClick={() => {
              if (byFile) {
                void action.run(
                  () => onMake({ upTo: null, records: sendable.map(pickOf) }),
                  () => '',
                );
                return;
              }
              void action.run(
                async () => {
                  const answer = await sendRecords(sendable.map(pickOf));
                  setSelected(new Set());
                  await onSent();
                  return answer;
                },
                ({ queued, skipped }) =>
                  `${count(queued, 'record')} on ${queued === 1 ? 'its' : 'their'} way.${
                    skipped === 0
                      ? ''
                      : ` ${count(skipped, 'record')} did not go, because something changed. Look again.`
                  }`,
              );
            }}
          >
            {byFile ? 'Make a file of ' : 'Send'}
            {sendable.length === picked.length
              ? byFile && 'these'
              : `${byFile ? '' : ' '}${String(sendable.length)} of them`}
          </Button>
          <Button
            disabled={picked.length === 0}
            onClick={() => {
              setLeaving(true);
            }}
          >
            Leave out
          </Button>
        </BulkActionBar>
      )}
      <DataTable
        caption={`Records ready ${byFile ? 'for a file' : 'to send'}, oldest first`}
        captionHidden
        columns={readyColumns(journals)}
        rows={found.records}
        rowKey={keyOf}
        {...(canSend
          ? {
              selection: {
                selected,
                onSelectedChange: setSelected,
                label: (record: ReadyRecord) =>
                  `Select ${accountsKinds[record.kind].toLowerCase()} of ${pounds(record.amountMinor, record.currency)}, ${record.partyName ?? 'unknown'}, ${formatDate(record.dated)}`,
              },
            }
          : {})}
        empty={
          <p className="text-body text-muted">
            {list.key !== ''
              ? 'Nothing matches.'
              : byFile
                ? 'Nothing is waiting for a file.'
                : 'Nothing is waiting to go.'}
          </p>
        }
      />
      <Pager
        list={list}
        page={found.page}
        pageSize={found.pageSize}
        total={found.total}
        label="Pages of records to send"
      />
      {leaving && (
        <LeaveOutDialog
          records={picked}
          onClose={() => {
            setLeaving(false);
          }}
          onDone={(notice) => {
            setLeaving(false);
            setSelected(new Set());
            void onSent().then(() => {
              action.say(notice);
            });
          }}
        />
      )}
    </Panel>
  );
}

function stepsFor({ steps, counts, unmapped }: AccountsOverview, canManage: boolean): Step[] {
  const found: Step[] = [];
  if (steps.includes('codes')) {
    found.push({
      key: 'codes',
      tone: 'warning',
      title: 'Enter your account codes',
      detail:
        'Fairfold cannot read them from your package, so it needs a list of the ones grants go to.',
      to: ACCOUNTS_CODES_PATH,
      link: canManage ? 'Enter them' : 'See the list',
    });
  } else if (steps.length > 0 && !steps.includes('sign_in')) {
    found.push({
      key: 'setup',
      tone: 'warning',
      title: 'Finish setting it up',
      detail: steps.map((step) => accountsSteps[step]).join(' '),
      to: ACCOUNTS_SETTINGS_PATH,
      link: canManage ? 'Set it up' : 'See the settings',
    });
  }
  if (counts.failed > 0) {
    found.push({
      key: 'failed',
      tone: 'danger',
      title: `${count(counts.failed, 'record')} refused`,
      detail: 'Your accounts package would not take what was sent, and said why.',
      to: `${ACCOUNTS_RECORDS_PATH}?show=failed`,
      link: 'See which',
    });
  }
  if (counts.differs > 0) {
    found.push({
      key: 'differs',
      tone: 'warning',
      title: `${count(counts.differs, 'record')} different in your accounts`,
      detail: 'Fairfold and your accounts disagree. Someone needs to decide which is right.',
      to: `${ACCOUNTS_RECORDS_PATH}?show=differs`,
      link: 'See which',
    });
  }
  if (counts.files > 0) {
    found.push({
      key: 'files',
      tone: 'info',
      title: `${count(counts.files, 'file')} not marked as imported`,
      detail: 'Import each one into your accounts, then say so, or take it back.',
      to: ACCOUNTS_FILES_PATH,
      link: 'See the files',
    });
  }
  if (counts.held > 0 && steps.length === 0) {
    found.push({
      key: 'held',
      tone: 'info',
      title: `${count(counts.held, 'record')} cannot go yet`,
      detail: 'Each needs an account, or something else sent first.',
      to: `${ACCOUNTS_PATH}?show=held`,
      link: 'See which',
    });
  }
  if (unmapped > 0 && steps.length === 0) {
    found.push({
      key: 'unmapped',
      tone: 'info',
      title: `${count(unmapped, 'programme, fund or kind', 'programmes, funds and kinds')} not matched to your accounts yet`,
      detail:
        'What is on them goes to your general accounts, with no category. That may be what you want.',
      to: ACCOUNTS_SETTINGS_PATH,
      link: 'Match them',
    });
  }
  return found;
}

function Linked({
  overview,
  link,
  onChanged,
}: {
  overview: AccountsOverview;
  link: AccountsLink;
  onChanged: (overview: AccountsOverview) => void;
}) {
  const list = usePagedList();
  const { state, retry } = useLoad(loadReady, list.key);
  const [read, setRead] = useState<ReadyList | null>(null);
  const [readFor, setReadFor] = useState(list.key);
  // What was read after a change stands until the address asks for something else.
  if (readFor !== list.key) {
    setReadFor(list.key);
    setRead(null);
  }
  const canSend = useCan('finance.accounts.send');
  const canManage = useCan('finance.accounts.manage');
  const action = useAction();
  const navigate = useNavigate();
  const { journals, file } = accountsPackages[link.package];
  const make = async (input: AccountsFileInput) => {
    const made = await makeAccountsFile(input);
    navigate(accountsFilePath(made.id));
  };
  const { counts } = overview;
  const again = useCallback(async () => {
    const [next, ready] = await Promise.all([loadAccounts(), loadReady(list.key)]);
    onChanged(next);
    setRead(ready);
  }, [list.key, onChanged]);
  const signedOut = overview.steps.includes('sign_in');
  const reading = !file && link.refreshedAt === null && link.status !== 'stopped';
  useWatch(!signedOut && (link.status === 'new' || (!file && counts.waiting > 0)), again);
  const ready = (list: ReadyList) => (
    <Ready
      list={list}
      byFile={file}
      journals={journals}
      onMake={make}
      canSend={canSend}
      action={action}
      onSent={again}
    />
  );
  return (
    <>
      {link.status === 'stopped' && link.problem !== null && (
        <Notice
          tone="danger"
          title="The link has stopped"
          action={
            canManage ? <Link to={ACCOUNTS_SETTINGS_PATH}>Go to the settings</Link> : undefined
          }
        >
          {accountsProblems[link.problem]}
        </Notice>
      )}
      {signedOut && <SignIn link={link} returnTo={overview.returnTo} canManage={canManage} />}
      {signedOut && link.refreshedAt === null ? null : reading ? (
        <Notice
          tone="info"
          title={`Reading your accounts from ${accountsPackages[link.package].label}`}
        >
          This takes a few seconds. The page carries on by itself.
        </Notice>
      ) : (
        <>
          <Stats
            label="Records"
            items={[
              {
                label: file ? 'Ready for a file' : 'Ready to send',
                value: formatNumber(counts.ready),
                detail:
                  counts.held === 0
                    ? `Since ${formatDate(link.settings.startOn)}`
                    : `${formatNumber(counts.held)} more need something first`,
              },
              file
                ? {
                    label: 'In a file',
                    value: formatNumber(counts.waiting),
                    detail: 'Not marked as imported',
                  }
                : { label: 'On their way', value: formatNumber(counts.waiting) },
              {
                label: 'In your accounts',
                value: formatNumber(counts.sent),
                detail: file
                  ? 'In files marked as imported'
                  : link.checkedAt === null
                    ? 'Not checked yet'
                    : `Checked ${formatTime(link.checkedAt)}`,
              },
              { label: 'Left out', value: formatNumber(counts.leftOut) },
            ]}
          />
          <StepList steps={stepsFor(overview, canManage)} />
          {file && canSend && overview.steps.length === 0 && counts.ready > 0 && (
            <MakeFile waiting={counts.ready} onMake={make} />
          )}
          {read === null ? (
            <WhenLoaded state={state} label="Loading what is ready" retry={retry}>
              {(loaded) => ready(loaded)}
            </WhenLoaded>
          ) : (
            ready(read)
          )}
          {canSend && !file && !signedOut && (
            <p className="flex flex-wrap items-center gap-3 text-body text-muted">
              What your accounts say is read once a day.
              <Button
                onClick={() =>
                  void action.run(
                    async () => {
                      onChanged(await refreshAccounts());
                    },
                    () => 'Reading your accounts again. This takes a few seconds.',
                  )
                }
              >
                Read them again now
              </Button>
            </p>
          )}
        </>
      )}
    </>
  );
}

function Accounts({ loaded }: { loaded: AccountsOverview }) {
  const [overview, setOverview] = useState(loaded);
  const canManage = useCan('finance.accounts.manage');
  const { link } = overview;
  if (link === null) {
    return canManage ? (
      <Connect overview={overview} onLinked={setOverview} />
    ) : (
      <EmptyState title="No accounts package is linked">
        <p>An administrator, or someone who looks after finance, can link one here.</p>
      </EmptyState>
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex flex-wrap items-center gap-2 text-body text-ink">
          <Tag tone={linkTones[link.status]}>{accountsLinkStatuses[link.status]}</Tag>
          <span className="font-semibold">{accountsPackages[link.package].label}</span>
          {link.organisationName !== null && (
            <span className="text-muted">
              {link.organisationName}
              {link.organisationCurrency === null ? '' : `, kept in ${link.organisationCurrency}`}
            </span>
          )}
          {link.layout !== null && link.organisationCurrency !== null && (
            <span className="text-muted">Kept in {link.organisationCurrency}</span>
          )}
        </p>
        <p className="flex flex-wrap gap-2">
          {link.layout !== null && (
            <>
              <LinkButton to={ACCOUNTS_FILES_PATH}>Files</LinkButton>
              <LinkButton to={ACCOUNTS_CODES_PATH}>Codes</LinkButton>
              <LinkButton to={ACCOUNTS_LAYOUT_PATH}>Layout</LinkButton>
            </>
          )}
          <LinkButton to={ACCOUNTS_RECORDS_PATH}>Records sent</LinkButton>
          <LinkButton to={ACCOUNTS_SETTINGS_PATH}>Settings</LinkButton>
        </p>
      </div>
      <Linked overview={overview} link={link} onChanged={setOverview} />
    </>
  );
}

export default function AccountsPage() {
  const { state, retry } = useLoad(loadAccounts);
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Send awards, payments, money owed, gifts and Gift Aid to your accounts package, and see where each one stands there. Your accounts stay the book of record, and nothing goes without you."
        breadcrumbs={[{ label: 'Payments', to: PAYMENTS_PATH }, { label: TITLE }]}
      >
        <PaymentsSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading the link" retry={retry}>
        {(loaded) => <Accounts loaded={loaded} />}
      </WhenLoaded>
    </PaymentsScreen>
  );
}
