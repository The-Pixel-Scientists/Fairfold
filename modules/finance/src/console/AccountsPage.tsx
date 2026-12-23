// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the organisation's accounts package (issue 389): setting it
// up, what is ready to send, and what needs someone. Nothing goes until a
// member sends it.

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  BulkActionBar,
  Button,
  DataTable,
  DateInput,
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
  Stats,
  Tag,
  Textarea,
  useAction,
  useCan,
  useLoad,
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
  accountsLinkStatuses,
  accountsPackageKeys,
  accountsPackages,
  accountsProblems,
  accountsSteps,
  MAX_SEND,
  readyShows,
} from '../contracts/index.ts';
import type {
  AccountsLink,
  AccountsOverview,
  AccountsPackageKey,
  ReadyList,
  ReadyRecord,
} from '../contracts/index.ts';
import { LineList, useWatch } from './accounts-parts.tsx';
import {
  leaveOutRecords,
  linkAccounts,
  loadAccounts,
  loadReady,
  refreshAccounts,
  sendRecords,
} from './loaders.ts';
import { LinkButton, None, PaymentsScreen, StepList } from './owed-parts.tsx';
import type { Step } from './owed-parts.tsx';
import {
  ACCOUNTS_PATH,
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
  const [startOn, setStartOn] = useState<string | null>(today());
  const stepUp = useStepUp();
  const words = accountsPackages[chosen];
  const form = useSubmit(['package', 'accountName', 'secret', 'startOn'], async () => {
    const start = { startOn: startOn ?? '' };
    const linked = await stepUp.run(() =>
      linkAccounts(
        chosen === 'practice'
          ? { package: chosen, ...start }
          : { package: chosen, accountName, secret, ...start },
      ),
    );
    if (linked === null) return;
    setSecret('');
    onLinked(linked);
  });
  return (
    <Panel title="Link your accounts package">
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {!overview.canKeepCredentials && (
          <Notice tone="info" title="Only practice accounts can be linked on this server">
            It is not set up to keep the credentials of an accounts package. Whoever runs it needs
            to set the connections key first. The admin guide says how.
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
        <DateInput
          id="startOn"
          legend="Start from"
          hint="Anything dated earlier is left alone, because it is already in your accounts. The first day of your financial year is a good place to start."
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

const readyColumns: readonly Column<ReadyRecord>[] = [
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
            <Link to={record.path}>
              {record.detail}
              <span className="sr-only">, {record.partyName}</span>
            </Link>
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
        <details>
          <summary className="min-h-target cursor-pointer content-center">
            {goesTo(record)}
            {record.uncoded && ' (no category)'}
          </summary>
          <LineList
            lines={record.lines}
            currency={record.currency}
            journal={record.kind === 'award'}
          />
        </details>
      ),
  },
];

/** What stands in Fairfold and is not in the accounts yet, to send or leave out. */
function Ready({
  list: found,
  canSend,
  action,
  onSent,
}: {
  list: ReadyList;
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
    <Panel title="Ready to send">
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
            onClick={() =>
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
              )
            }
          >
            Send{sendable.length === picked.length ? '' : ` ${String(sendable.length)} of them`}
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
        caption="Records ready to send, oldest first"
        captionHidden
        columns={readyColumns}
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
            {list.key === '' ? 'Nothing is waiting to go.' : 'Nothing matches.'}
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
  if (steps.length > 0) {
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
  const { counts } = overview;
  const again = useCallback(async () => {
    const [next, ready] = await Promise.all([loadAccounts(), loadReady(list.key)]);
    onChanged(next);
    setRead(ready);
  }, [list.key, onChanged]);
  const reading = link.refreshedAt === null && link.status !== 'stopped';
  useWatch(link.status === 'new' || counts.waiting > 0, again);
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
      {reading ? (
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
                label: 'Ready to send',
                value: formatNumber(counts.ready),
                detail:
                  counts.held === 0
                    ? `Since ${formatDate(link.settings.startOn)}`
                    : `${formatNumber(counts.held)} more need something first`,
              },
              { label: 'On their way', value: formatNumber(counts.waiting) },
              {
                label: 'In your accounts',
                value: formatNumber(counts.sent),
                detail:
                  link.checkedAt === null
                    ? 'Not checked yet'
                    : `Checked ${formatTime(link.checkedAt)}`,
              },
              { label: 'Left out', value: formatNumber(counts.leftOut) },
            ]}
          />
          <StepList steps={stepsFor(overview, canManage)} />
          {read === null ? (
            <WhenLoaded state={state} label="Loading what is ready" retry={retry}>
              {(loaded) => <Ready list={loaded} canSend={canSend} action={action} onSent={again} />}
            </WhenLoaded>
          ) : (
            <Ready list={read} canSend={canSend} action={action} onSent={again} />
          )}
          {canSend && (
            <p className="flex flex-wrap items-center gap-3 text-body text-muted">
              What your accounts say is read once a day.
              <Button
                variant="quiet"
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
        </p>
        <p className="flex flex-wrap gap-2">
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
        description="Send awards, payments and money owed to your accounts package, and see where each one stands there. Your accounts stay the book of record, and nothing goes until you send it."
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
