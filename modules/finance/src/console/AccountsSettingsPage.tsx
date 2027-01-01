// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the link to the accounts package is set: what is sent and how it
// arrives, the accounts and categories each part goes to, and the
// connection itself. Changing any of it asks the member to confirm it is
// them, because it decides where money shows in the accounts.

import {
  Button,
  CheckboxGroup,
  DataTable,
  DateInput,
  EmptyState,
  ErrorSummary,
  FormDialog,
  FormField,
  formatTime,
  Input,
  Link,
  PageHeader,
  Panel,
  RadioGroup,
  Select,
  SummaryList,
  Tag,
  useAction,
  useCan,
  useListView,
  useLoad,
  useStepUp,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column, StepUp } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import {
  accountsLinkStatuses,
  accountsPackages,
  accountsProblems,
  accountsPurposes,
  accountsSends,
  arriveAs,
  mappingSubjects,
  paymentsAs,
  purposesOf,
} from '../contracts/index.ts';
import type {
  AccountsChoices,
  AccountsItem,
  AccountsLink,
  AccountsLinkSettings,
  AccountsOverview,
  AccountsPurpose,
  AccountsSend,
  ArriveAs,
  MappingSubject,
  PaymentsAs,
} from '../contracts/index.ts';
import { useWatch } from './accounts-parts.tsx';
import { SignIn, SignInAsField, SignInButton } from './accounts-sign-in.tsx';
import { codeFrom } from './code-list.ts';
import {
  endAccounts,
  loadAccountsSettings,
  refreshAccounts,
  saveAccountsSettings,
  saveCredentials,
  saveMapping,
} from './loaders.ts';
import { LinkButton, None, PaymentsScreen } from './owed-parts.tsx';
import {
  ACCOUNTS_CODES_PATH,
  ACCOUNTS_LAYOUT_PATH,
  ACCOUNTS_PATH,
  PAYMENTS_PATH,
} from './paths.ts';
import { linkTones } from './words.ts';

const TITLE = 'Accounts link settings';

type Mapping = AccountsChoices['mappings'][number];

const entries = <K extends string, V>(record: Readonly<Record<K, V>>) =>
  Object.entries(record) as [K, V][];

/**
 * An account by its code and name. A bank account read from a package has an
 * id of the package's own for a code, so it goes by name, and so does an
 * account on a list with no codes, whose code was made from its name, and
 * every account of a package that has no `codes`.
 */
const nameOf = ({ id, name, class: group }: AccountsItem, codes: boolean) =>
  !codes || group === 'bank' || id === codeFrom(name) ? name : `${id} ${name}`;

/** A choice of account, by its code and name, grouped as the package groups them. */
function AccountSelect({
  value,
  items,
  codes,
  empty,
  onChange,
}: {
  value: string | null;
  items: readonly AccountsItem[];
  /** Whether people know them by their codes. */
  codes: boolean;
  /** What choosing none means. */
  empty: string;
  onChange: (value: string | null) => void;
}) {
  const groups = Map.groupBy(items, (item) => item.class ?? '');
  const option = (item: AccountsItem) => (
    <option key={item.id} value={item.id}>
      {nameOf(item, codes)}
    </option>
  );
  return (
    <Select
      value={value ?? ''}
      onChange={(event) => {
        onChange(event.currentTarget.value === '' ? null : event.currentTarget.value);
      }}
    >
      <option value="">{empty}</option>
      {[...groups].map(([group, own]) =>
        group === '' || groups.size === 1 ? (
          own.map(option)
        ) : (
          <optgroup key={group} label={group}>
            {own.map(option)}
          </optgroup>
        ),
      )}
      {value !== null && !items.some(({ id }) => id === value) && (
        <option value={value}>
          {codes ? `${value} (no longer in your accounts)` : 'One no longer in your accounts'}
        </option>
      )}
    </Select>
  );
}

const FIELDS = [
  'startOn',
  'sends',
  'paymentsAs',
  'arriveAs',
  'accounts.grants',
  'accounts.work',
  'accounts.payable',
  'accounts.bank',
  'accounts.returned',
  'accounts.receivable',
  'accounts.donations',
  'accounts.gift_aid',
  'accounts.fees',
  'donorsName',
  'programmeCategoryId',
  'fundCategoryId',
  'journalId',
] as const;

/** The accounts that only income goes to. */
const INCOME: readonly AccountsPurpose[] = ['donations', 'gift_aid', 'fees'];

/** What leaving an account empty means, where that is an answer. */
const noAccount: Partial<Record<AccountsPurpose, string>> = {
  returned: 'Take it off the cost of the grant',
  gift_aid: 'The same as donations',
};

function SettingsForm({
  link,
  choices,
  stepUp,
  onSaved,
}: {
  link: AccountsLink;
  choices: AccountsChoices;
  stepUp: StepUp;
  onSaved: (overview: AccountsOverview) => void;
}) {
  const [draft, setDraft] = useState<AccountsLinkSettings>(link.settings);
  const set = (values: Partial<AccountsLinkSettings>) => {
    setDraft((now) => ({ ...now, ...values }));
  };
  const opened = useOpened({ updatedAt: link.settingsUpdatedAt });
  const form = useSubmit(FIELDS, async () => {
    const saved = await stepUp.run(() => opened((options) => saveAccountsSettings(draft, options)));
    if (saved !== null) onSaved(saved.overview);
  });
  const category = (id: 'programmeCategoryId' | 'fundCategoryId', label: string, hint: string) => (
    <FormField id={id} label={label} hint={hint} error={form.errorFor(id)}>
      <Select
        value={draft[id] ?? ''}
        onChange={(event) => {
          const { value } = event.currentTarget;
          set({ [id]: value === '' ? null : value });
        }}
      >
        <option value="">Do not send one</option>
        {choices.categories.map((each) => (
          <option key={each.id} value={each.id}>
            {each.name}
          </option>
        ))}
      </Select>
    </FormField>
  );
  const { journals, file, drafts, codes, picksJournal, categoryLabel } =
    accountsPackages[link.package];
  const wanted = (purpose: AccountsPurpose) =>
    purpose === 'payable'
      ? draft.sends.includes('awards')
      : purpose === 'receivable'
        ? draft.sends.includes('owed')
        : !INCOME.includes(purpose) || draft.sends.includes('income');
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="What to send">
        <div className="flex max-w-2xl flex-col gap-5">
          <CheckboxGroup
            id="sends"
            legend="Send these"
            name="sends"
            values={draft.sends}
            error={form.errorFor('sends')}
            onValuesChange={(values) => {
              set({ sends: values as AccountsSend[] });
            }}
            options={entries(accountsSends).map(([value, { label, about }]) => ({
              value,
              label: (
                <>
                  {label}
                  <span className="block text-sm text-muted">{about}</span>
                </>
              ),
            }))}
          />
          {draft.sends.includes('payments') && !journals && (
            <RadioGroup
              id="paymentsAs"
              legend="How a payment arrives"
              name="paymentsAs"
              value={draft.paymentsAs}
              error={form.errorFor('paymentsAs')}
              onValueChange={(value) => {
                set({ paymentsAs: value as PaymentsAs });
              }}
              options={entries(paymentsAs).map(([value, { label, about }]) => ({
                value,
                label,
                hint: about,
              }))}
            />
          )}
          {!file && !drafts && (
            <p className="text-body text-muted">
              {accountsPackages[link.package].label} keeps no drafts of these, so everything you
              send counts in your accounts as soon as it arrives.
            </p>
          )}
          {drafts && (
            <RadioGroup
              id="arriveAs"
              legend={
                journals ? 'How journal entries arrive' : 'How journals, bills and invoices arrive'
              }
              name="arriveAs"
              value={draft.arriveAs}
              error={form.errorFor('arriveAs')}
              onValueChange={(value) => {
                set({ arriveAs: value as ArriveAs });
              }}
              options={entries(arriveAs).map(([value, { label, about }]) => ({
                value,
                label,
                hint: about,
              }))}
            />
          )}
          <DateInput
            id="startOn"
            legend="Start from"
            hint="Anything dated earlier is left alone."
            value={draft.startOn}
            error={form.errorFor('startOn')}
            onChange={(startOn) => {
              set({ startOn: startOn ?? '' });
            }}
          />
        </div>
      </Panel>
      <Panel title="Where it goes">
        <div className="flex max-w-2xl flex-col gap-5">
          {picksJournal && (
            <FormField
              id="journalId"
              label="Journal"
              hint="The journal every entry goes in."
              error={form.errorFor('journalId')}
            >
              <AccountSelect
                value={draft.journalId}
                items={choices.journals}
                codes={codes}
                empty="Not chosen yet"
                onChange={(journalId) => {
                  set({ journalId });
                }}
              />
            </FormField>
          )}
          {purposesOf(link.package)
            .filter(wanted)
            .map((purpose) => (
              <FormField
                key={purpose}
                id={`accounts.${purpose}`}
                label={accountsPurposes[purpose].label}
                hint={accountsPurposes[purpose].about}
                error={form.errorFor(`accounts.${purpose}`)}
              >
                <AccountSelect
                  value={draft.accounts[purpose]}
                  items={purpose === 'bank' ? choices.banks : choices.accounts}
                  codes={codes}
                  empty={noAccount[purpose] ?? 'Not chosen yet'}
                  onChange={(code) => {
                    set({ accounts: { ...draft.accounts, [purpose]: code } });
                  }}
                />
              </FormField>
            ))}
          {draft.sends.includes('income') && (
            <FormField
              id="donorsName"
              label="Name for donors"
              hint="Your accounts show gifts from this name. Nobody who gave is ever named there."
              error={form.errorFor('donorsName')}
            >
              <Input
                value={draft.donorsName}
                onChange={(event) => {
                  set({ donorsName: event.currentTarget.value });
                }}
              />
            </FormField>
          )}
          {choices.categories.length > 0 && (
            <>
              {category(
                'programmeCategoryId',
                `${categoryLabel} for programmes`,
                'Each programme is then matched to one of its options below.',
              )}
              {category(
                'fundCategoryId',
                `${categoryLabel} for funds`,
                'Each fund is then matched to one of its options below.',
              )}
            </>
          )}
        </div>
      </Panel>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save the settings
        </Button>
      </div>
    </form>
  );
}

const categoryFor = (settings: AccountsLinkSettings, subject: MappingSubject): string | null =>
  subject === 'programme'
    ? settings.programmeCategoryId
    : subject === 'fund'
      ? settings.fundCategoryId
      : null;

function MappingDialog({
  mapping,
  link,
  choices,
  stepUp,
  onClose,
  onSaved,
}: {
  mapping: Mapping;
  link: AccountsLink;
  choices: AccountsChoices;
  stepUp: StepUp;
  onClose: () => void;
  onSaved: (choices: AccountsChoices) => void;
}) {
  const [accountCode, setAccountCode] = useState(mapping.accountCode);
  const [incomeAccountCode, setIncomeAccountCode] = useState(mapping.incomeAccountCode);
  const [optionId, setOptionId] = useState(mapping.optionId);
  const { label, file, codes, categoryLabel } = accountsPackages[link.package];
  const category = choices.categories.find(
    ({ id }) => id === categoryFor(link.settings, mapping.subject),
  );
  const isFund = mapping.subject === 'fund';
  const opened = useOpened(mapping);
  const form = useSubmit(['accountCode', 'incomeAccountCode', 'optionId'], async () => {
    const { subject, key } = mapping;
    const saved = await stepUp.run(() =>
      opened((options) =>
        saveMapping({ subject, key, accountCode, incomeAccountCode, optionId }, options),
      ),
    );
    if (saved !== null) onSaved(saved);
  });
  return (
    <FormDialog
      title={mapping.name}
      submit="Save"
      form={form}
      paused={stepUp.asking}
      onClose={onClose}
    >
      <FormField
        id="accountCode"
        label={isFund ? 'Account for what is spent' : 'Account'}
        error={form.errorFor('accountCode')}
      >
        <AccountSelect
          value={accountCode}
          items={choices.accounts}
          codes={codes}
          empty="The general account"
          onChange={setAccountCode}
        />
      </FormField>
      {isFund && (
        <FormField
          id="incomeAccountCode"
          label="Account for gifts and Gift Aid"
          error={form.errorFor('incomeAccountCode')}
        >
          <AccountSelect
            value={incomeAccountCode}
            items={choices.accounts}
            codes={codes}
            empty="The general accounts"
            onChange={setIncomeAccountCode}
          />
        </FormField>
      )}
      {category !== undefined && (
        <FormField
          id="optionId"
          label={category.name}
          hint={
            file
              ? 'One of its options. Add it to your account codes first if it is not here.'
              : `One of the options of this ${categoryLabel.toLowerCase()}. Add it in ${label} first if it is not here, then read your accounts again.`
          }
          error={form.errorFor('optionId')}
        >
          <Select
            value={optionId ?? ''}
            onChange={(event) => {
              setOptionId(event.currentTarget.value === '' ? null : event.currentTarget.value);
            }}
          >
            <option value="">None</option>
            {category.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </Select>
        </FormField>
      )}
    </FormDialog>
  );
}

function Mappings({
  link,
  choices,
  canManage,
  stepUp,
  action,
  onSaved,
}: {
  link: AccountsLink;
  choices: AccountsChoices;
  canManage: boolean;
  stepUp: StepUp;
  action: Action;
  onSaved: (choices: AccountsChoices) => void;
}) {
  const [open, setOpen] = useState<Mapping | null>(null);
  const { codes } = accountsPackages[link.package];
  const accountName = (code: string) => {
    const found = choices.accounts.find(({ id }) => id === code);
    if (found !== undefined) return nameOf(found, codes);
    return codes ? `${code} (no longer there)` : 'No longer there';
  };
  const optionName = (id: string) =>
    choices.categories.flatMap(({ options }) => options).find((option) => option.id === id)?.name ??
    'No longer there';
  const columns: readonly Column<Mapping>[] = [
    {
      key: 'name',
      header: 'In Fairfold',
      rowHeader: true,
      sortable: true,
      cell: (mapping) => (
        <span className="block min-w-48 whitespace-normal">
          {mapping.name}
          {mapping.code !== null && (
            <span className="block text-sm font-normal text-muted">{mapping.code}</span>
          )}
        </span>
      ),
    },
    {
      key: 'subject',
      header: 'What it is',
      sortable: true,
      cell: (mapping) => mappingSubjects[mapping.subject],
    },
    {
      key: 'account',
      header: 'Account',
      cell: (mapping) =>
        mapping.accountCode === null && mapping.incomeAccountCode === null ? (
          <span className="text-muted">General account</span>
        ) : (
          <>
            {mapping.accountCode !== null && accountName(mapping.accountCode)}
            {mapping.incomeAccountCode !== null && (
              <span className="block">Income: {accountName(mapping.incomeAccountCode)}</span>
            )}
          </>
        ),
    },
    {
      key: 'option',
      header: 'Category',
      cell: (mapping) =>
        categoryFor(link.settings, mapping.subject) === null ? (
          <None words="Not sent" />
        ) : mapping.optionId === null ? (
          <Tag tone="warning">Not chosen</Tag>
        ) : (
          optionName(mapping.optionId)
        ),
    },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (mapping: Mapping) => (
              <Button
                onClick={() => {
                  setOpen(mapping);
                }}
              >
                Change<span className="sr-only"> {mapping.name}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];
  const view = useListView({
    list: 'accounts_mappings',
    noun: { one: 'entry', other: 'entries' },
    fileName: 'accounts-mappings',
    rows: choices.mappings,
    search: { label: 'Name or code', text: ({ name, code }) => `${name} ${code ?? ''}` },
    filters: [
      {
        key: 'subject',
        label: 'What it is',
        all: 'Anything',
        options: entries(mappingSubjects).map(([value, label]) => ({ value, label })),
        matches: (mapping, value) => mapping.subject === value,
      },
      {
        key: 'own',
        label: 'Account',
        all: 'Chosen or not',
        options: [
          { value: 'yes', label: 'Has its own' },
          { value: 'no', label: 'Has none of its own' },
        ],
        matches: (mapping, value) => (mapping.accountCode !== null) === (value === 'yes'),
      },
    ],
    sorts: {
      name: (mapping) => mapping.name,
      subject: (mapping) => Object.keys(mappingSubjects).indexOf(mapping.subject),
    },
    defaultSort: { key: 'subject', direction: 'ascending' },
    csv: [
      { header: 'Name', value: ({ name }) => name },
      { header: 'Code', value: ({ code }) => code ?? '' },
      { header: 'What it is', value: ({ subject }) => mappingSubjects[subject] },
      {
        header: 'Account',
        value: ({ accountCode }) =>
          accountCode === null ? '' : codes ? accountCode : accountName(accountCode),
      },
      {
        header: 'Category option',
        value: ({ optionId }) => (optionId === null ? '' : optionName(optionId)),
      },
    ],
  });
  return (
    <Panel title="Programmes, funds and kinds">
      <p className="text-body text-muted">
        Give any of these an account of its own. A fund's account comes first, then the programme's,
        then the general one chosen above.
      </p>
      {view.toolbar}
      <DataTable
        caption="Where each programme, fund and kind of money owed goes"
        captionHidden
        columns={columns}
        rows={view.rows}
        rowKey={(mapping) => `${mapping.subject}/${mapping.key}`}
        sort={view.sort}
        onSortChange={view.onSortChange}
        empty={<p className="text-body text-muted">Nothing matches.</p>}
      />
      {view.pager}
      {open !== null && (
        <MappingDialog
          mapping={open}
          link={link}
          choices={choices}
          stepUp={stepUp}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            action.say(`${open.name} saved.`);
            setOpen(null);
            onSaved(saved);
          }}
        />
      )}
    </Panel>
  );
}

function CredentialsDialog({
  link,
  stepUp,
  onClose,
  onSaved,
}: {
  link: AccountsLink;
  stepUp: StepUp;
  onClose: () => void;
  onSaved: (overview: AccountsOverview) => void;
}) {
  const words = accountsPackages[link.package];
  const [accountName, setAccountName] = useState(link.accountName ?? '');
  const [secret, setSecret] = useState('');
  const [signInAs, setSignInAs] = useState(link.signInAs);
  const opened = useOpened({ updatedAt: link.credentialsUpdatedAt });
  const form = useSubmit(['accountName', 'secret', 'signInAs'], async () => {
    const saved = await stepUp.run(() =>
      opened((options) => saveCredentials({ accountName, secret, signInAs }, options)),
    );
    if (saved !== null) onSaved(saved);
  });
  return (
    <FormDialog
      title={`Enter the ${words.label} credentials again`}
      description="For a new secret, or if the link has stopped. What was sent stays as it is."
      submit="Save and try them"
      form={form}
      paused={stepUp.asking}
      onClose={onClose}
    >
      <FormField
        id="accountName"
        label={words.accountLabel}
        {...(words.signsIn
          ? { hint: `For another app, someone has to sign in to ${words.label} again after this.` }
          : {})}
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
      {words.userLabel !== '' && (
        <SignInAsField
          value={signInAs ?? ''}
          error={form.errorFor('signInAs')}
          onChange={setSignInAs}
        />
      )}
    </FormDialog>
  );
}

function EndDialog({
  link,
  stepUp,
  onClose,
  onEnded,
}: {
  link: AccountsLink;
  stepUp: StepUp;
  onClose: () => void;
  onEnded: (overview: AccountsOverview) => void;
}) {
  const form = useSubmit([], async () => {
    const ended = await stepUp.run(endAccounts);
    if (ended !== null) onEnded(ended);
  });
  return (
    <FormDialog
      title={`End the link to ${accountsPackages[link.package].label}`}
      description={`${
        accountsPackages[link.package].file
          ? 'No more files can be made, and your codes and the layout go with it. Import or take back any file you have not dealt with first.'
          : `Nothing more is sent and the credentials are deleted.${
              accountsPackages[link.package].signsIn
                ? ` Disconnect the app in ${accountsPackages[link.package].label} as well.`
                : ''
            }`
      } What is already in your accounts stays there, but the list of what was sent no longer shows here. If you link again, start from a later date, or what was sent before will be offered a second time. A later date leaves out whatever has not been sent by then, so send what is ready first.`}
      submit="End the link"
      tone="danger"
      form={form}
      paused={stepUp.asking}
      onClose={onClose}
    />
  );
}

function Connection({
  link,
  signedOut,
  canManage,
  stepUp,
  action,
  onChanged,
}: {
  link: AccountsLink;
  /** Whether someone has to sign in to the package before anything is read or sent. */
  signedOut: boolean;
  canManage: boolean;
  stepUp: StepUp;
  action: Action;
  onChanged: (overview: AccountsOverview) => void;
}) {
  const [open, setOpen] = useState<'credentials' | 'end' | null>(null);
  const canRead = useCan('finance.accounts.send');
  const words = accountsPackages[link.package];
  const close = () => {
    setOpen(null);
  };
  return (
    <Panel title="The connection">
      <SummaryList
        items={[
          { term: 'Package', value: words.label },
          {
            term: 'Status',
            value: (
              <>
                <Tag tone={linkTones[link.status]}>{accountsLinkStatuses[link.status]}</Tag>
                {link.problem !== null && (
                  <span className="mt-1 block">{accountsProblems[link.problem]}</span>
                )}
              </>
            ),
          },
          ...(link.organisationName === null
            ? []
            : [{ term: 'Accounts of', value: link.organisationName }]),
          ...(link.accountName === null
            ? []
            : [{ term: words.accountLabel, value: link.accountName }]),
          ...(link.signInAs === null ? [] : [{ term: words.userLabel, value: link.signInAs }]),
          ...(link.testCompany ? [{ term: 'Company', value: 'A test company' }] : []),
          ...(words.signsIn
            ? [{ term: `Signed in to ${words.label}`, value: link.signedIn ? 'Yes' : 'No' }]
            : []),
          {
            term: words.file ? 'Codes entered' : 'Accounts read',
            value: link.refreshedAt === null ? 'Not yet' : formatTime(link.refreshedAt),
          },
          { term: 'Linked', value: formatTime(link.createdAt) },
        ]}
      />
      <div className="flex flex-wrap gap-2">
        {words.file && (
          <>
            <LinkButton to={ACCOUNTS_CODES_PATH}>Your account codes</LinkButton>
            <LinkButton to={ACCOUNTS_LAYOUT_PATH}>Layout of the file</LinkButton>
          </>
        )}
        {canRead && !words.file && !signedOut && (
          <Button
            onClick={() =>
              void action.run(refreshAccounts, (overview) => {
                onChanged(overview);
                return 'Reading your accounts again. This takes a few seconds.';
              })
            }
          >
            Read the accounts again
          </Button>
        )}
        {canManage && words.signsIn && !signedOut && <SignInButton link={link} again />}
        {canManage && words.credentials && (
          <Button
            onClick={() => {
              setOpen('credentials');
            }}
          >
            Enter the credentials again
          </Button>
        )}
        {canManage && (
          <Button
            variant="dangerOutline"
            onClick={() => {
              setOpen('end');
            }}
          >
            End the link
          </Button>
        )}
      </div>
      {open === 'credentials' && (
        <CredentialsDialog
          link={link}
          stepUp={stepUp}
          onClose={close}
          onSaved={(overview) => {
            close();
            onChanged(overview);
            action.say('Saved. Trying them now.');
          }}
        />
      )}
      {open === 'end' && (
        <EndDialog
          link={link}
          stepUp={stepUp}
          onClose={close}
          onEnded={(overview) => {
            close();
            onChanged(overview);
          }}
        />
      )}
    </Panel>
  );
}

function named(items: readonly AccountsItem[], code: string | null, codes: boolean): string {
  if (code === null) return 'Not chosen';
  const item = items.find(({ id }) => id === code);
  if (item !== undefined) return nameOf(item, codes);
  return codes ? `${code} (no longer in your accounts)` : 'One no longer in your accounts';
}

/** What the settings are, for a member who may not change them. */
function SettingsShown({ link, choices }: { link: AccountsLink; choices: AccountsChoices }) {
  const { settings } = link;
  const { journals, drafts, codes, picksJournal } = accountsPackages[link.package];
  return (
    <Panel title="What is sent, and where">
      <SummaryList
        items={[
          {
            term: 'Sent',
            value:
              settings.sends.length === 0
                ? 'Nothing yet'
                : settings.sends.map((send) => accountsSends[send].label).join(', '),
          },
          ...(journals ? [] : [{ term: 'Payments', value: paymentsAs[settings.paymentsAs].label }]),
          ...(drafts
            ? [
                {
                  term: journals ? 'Journal entries' : 'Journals, bills and invoices',
                  value: arriveAs[settings.arriveAs].label,
                },
              ]
            : []),
          ...(picksJournal
            ? [{ term: 'Journal', value: named(choices.journals, settings.journalId, codes) }]
            : []),
          ...purposesOf(link.package)
            .filter((purpose) => !INCOME.includes(purpose) || settings.sends.includes('income'))
            .map((purpose) => {
              const { label } = accountsPurposes[purpose];
              const code = settings.accounts[purpose];
              const items = purpose === 'bank' ? choices.banks : choices.accounts;
              return {
                term: label,
                value:
                  code === null ? (noAccount[purpose] ?? 'Not chosen') : named(items, code, codes),
              };
            }),
          ...(settings.sends.includes('income')
            ? [{ term: 'Name for donors', value: settings.donorsName }]
            : []),
        ]}
      />
    </Panel>
  );
}

type Loaded = Awaited<ReturnType<typeof loadAccountsSettings>>;

function Settings({ loaded }: { loaded: Loaded }) {
  const [now, setNow] = useState(loaded);
  const canManage = useCan('finance.accounts.manage');
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const { overview, choices } = now;
  const { link } = overview;
  const read = useCallback(async () => {
    setNow(await loadAccountsSettings());
  }, []);
  const signedOut = overview.steps.includes('sign_in');
  useWatch(link?.status === 'new' && !signedOut, read);
  const changed = (next: AccountsOverview) => {
    setNow((before) => ({ ...before, overview: next }));
  };
  if (link === null || choices === null) {
    return (
      <EmptyState title="No accounts package is linked">
        <p>
          <Link to={ACCOUNTS_PATH}>Link one first</Link>, then choose what is sent and where it
          goes.
        </p>
      </EmptyState>
    );
  }
  return (
    <>
      {action.said}
      {signedOut && <SignIn link={link} returnTo={overview.returnTo} canManage={canManage} />}
      <Connection
        link={link}
        signedOut={signedOut}
        canManage={canManage}
        stepUp={stepUp}
        action={action}
        onChanged={changed}
      />
      {link.refreshedAt !== null && (
        <>
          {canManage ? (
            // Started again once the accounts are read, so it offers what is there now.
            <SettingsForm
              key={link.refreshedAt}
              link={link}
              choices={choices}
              stepUp={stepUp}
              onSaved={(next) => {
                changed(next);
                action.say('Settings saved.');
              }}
            />
          ) : (
            <SettingsShown link={link} choices={choices} />
          )}
          <Mappings
            link={link}
            choices={choices}
            canManage={canManage}
            stepUp={stepUp}
            action={action}
            onSaved={(next) => {
              setNow((before) => ({ ...before, choices: next }));
            }}
          />
        </>
      )}
      {stepUp.dialog}
    </>
  );
}

export default function AccountsSettingsPage() {
  const { state, retry } = useLoad(loadAccountsSettings);
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="What goes to your accounts package, how it arrives and which account each part goes to."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Your accounts package', to: ACCOUNTS_PATH },
          { label: TITLE },
        ]}
      />
      <WhenLoaded state={state} label="Loading the settings" retry={retry}>
        {(loaded) => <Settings loaded={loaded} />}
      </WhenLoaded>
    </PaymentsScreen>
  );
}
