// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's list of its accounts package's codes, for a file to
// use (ADR 0088). Fairfold cannot read them from the package, so a member
// types them, pastes them from a spreadsheet, or takes them from a file the
// package exported.

import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Notice,
  PageHeader,
  Panel,
  SaidNotice,
  Select,
  Textarea,
  useCan,
  useLeaveGuard,
  useLoad,
  useStepUp,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { currencyName, currencyOf } from '@pixel-scientists/domain/platform';
import { fileWords, useOpened } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';

import { accountsCodesSchema, MAX_CODE_CATEGORIES, MAX_CODES } from '../contracts/index.ts';
import type { AccountsChoices, AccountsCodes, AccountsOverview } from '../contracts/index.ts';
import { NoFile } from './accounts-parts.tsx';
import { codesFromFile, readCodes, writeCodes, type CodeList } from './code-list.ts';
import { loadAccountsSettings, saveAccountsCodes } from './loaders.ts';
import { PaymentsScreen, refuse } from './owed-parts.tsx';
import {
  ACCOUNTS_LAYOUT_PATH,
  ACCOUNTS_PATH,
  ACCOUNTS_SETTINGS_PATH,
  PAYMENTS_PATH,
} from './paths.ts';
import { count } from './words.ts';

const TITLE = 'Your account codes';
const MAX_BYTES = 5 * 1024 * 1024;

interface CategoryDraft {
  /** Tells the boxes apart on the page. */
  key: string;
  /** Null until it is first saved. */
  id: string | null;
  name: string;
  text: string;
}

interface Draft {
  currency: string;
  accounts: string;
  banks: string;
  categories: CategoryDraft[];
}

const asText = (items: readonly { id: string; code: string | null; name: string }[]) =>
  writeCodes(items.map(({ id, code, name }) => ({ code: code ?? id, name })));

const draftOf = (choices: AccountsChoices, currency: string): Draft => ({
  currency,
  accounts: asText(choices.accounts),
  banks: asText(choices.banks),
  categories: choices.categories.map(({ id, name, options }) => ({
    key: id,
    id,
    name,
    text: asText(options),
  })),
});

/** A box of codes, with a way to fill it from a file. */
function CodesField({
  id,
  label,
  fill,
  hint,
  rows,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  /** Names the way to fill it from a file. */
  fill: string;
  hint: string;
  rows: number;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState('');
  /** Why a file was not read. It is not a result, so it does not wear the tick. */
  const [problem, setProblem] = useState('');
  async function take(file: File | undefined) {
    if (picker.current !== null) picker.current.value = '';
    if (file === undefined) return;
    setSaid('');
    setProblem('');
    if (file.size > MAX_BYTES) {
      setProblem('Choose a file of up to 5 MB.');
      return;
    }
    const text = codesFromFile(await fileWords(file));
    const found = readCodes(text).codes.length;
    if (found === 0) {
      setProblem('No codes were found in that file.');
      return;
    }
    onChange(text);
    setSaid(`${count(found, 'code')} read from ${file.name}. Check them, then save.`);
  }
  return (
    <div className="flex flex-col gap-3">
      <FormField id={id} label={label} hint={hint} error={error}>
        <Textarea
          rows={rows}
          value={value}
          spellCheck={false}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id={`${id}-file`}
        label={fill}
        optional
        hint="It is read on your computer, and replaces what is in the box."
      >
        <Input
          ref={picker}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          onChange={(event) => {
            void take(event.target.files?.[0]);
          }}
        />
      </FormField>
      <SaidNotice>{said}</SaidNotice>
      <div role="alert" className="empty:hidden">
        {problem !== '' && <Notice tone="danger" title={problem} />}
      </div>
    </div>
  );
}

/** What is wrong with the lists, said beside the box and by its line. */
function check(draft: Draft): AccountsCodes {
  const lists = {
    accounts: readCodes(draft.accounts),
    banks: readCodes(draft.banks),
    categories: draft.categories.map((category) => readCodes(category.text)),
  };
  const checked = accountsCodesSchema.safeParse({
    currency: draft.currency,
    accounts: lists.accounts.codes,
    banks: lists.banks.codes,
    categories: draft.categories.map(({ id, name }, at) => ({
      id,
      name,
      options: lists.categories[at]?.codes ?? [],
    })),
  });
  if (checked.success) return checked.data;
  const [issue] = checked.error.issues;
  const path = issue?.path ?? [];
  const message = issue?.message ?? 'Check the lists.';
  const at = (list: CodeList | undefined, index: PropertyKey | undefined) => {
    const line = typeof index === 'number' ? list?.lines[index] : undefined;
    return line === undefined ? message : `Line ${String(line)}: ${message}`;
  };
  if (path[0] === 'accounts') return refuse('accounts', at(lists.accounts, path[1]));
  if (path[0] === 'banks') return refuse('banks', at(lists.banks, path[1]));
  if (path[0] === 'categories' && typeof path[1] === 'number') {
    const field = `categories.${String(path[1])}`;
    return path[2] === 'options'
      ? refuse(`${field}.options`, at(lists.categories[path[1]], path[3]))
      : refuse(`${field}.name`, message);
  }
  return refuse(String(path[0] ?? 'accounts'), message);
}

function Codes({ overview, choices }: { overview: AccountsOverview; choices: AccountsChoices }) {
  const canManage = useCan('finance.accounts.manage');
  const stepUp = useStepUp();
  const currency = overview.link?.organisationCurrency ?? overview.currencies[0] ?? 'GBP';
  const [draft, setDraft] = useState(() => draftOf(choices, currency));
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const made = useRef(0);
  useLeaveGuard(dirty);
  const change = (next: Partial<Draft>) => {
    setDraft((now) => ({ ...now, ...next }));
    setDirty(true);
    setSaved(false);
  };
  const changeCategory = (key: string, next: Partial<CategoryDraft>) => {
    change({
      categories: draft.categories.map((each) => (each.key === key ? { ...each, ...next } : each)),
    });
  };
  const fields = [
    'accounts',
    'banks',
    'currency',
    ...draft.categories.flatMap((_, at) => [
      `categories.${String(at)}.name`,
      `categories.${String(at)}.options`,
    ]),
  ];
  const opened = useOpened(choices);
  const form = useSubmit(fields, async () => {
    const body = check(draft);
    const answer = await stepUp.run(() => opened((options) => saveAccountsCodes(body, options)));
    if (answer === null) return;
    setDraft(draftOf(answer, body.currency));
    setDirty(false);
    setSaved(true);
  });
  const currencies = [...new Set([currency, ...overview.currencies])];
  if (!canManage) {
    return (
      <Panel title="Codes">
        <p className="text-body text-muted">
          {count(choices.accounts.length, 'account')} and{' '}
          {count(choices.banks.length, 'bank account')} are on the list. An administrator, or
          someone who looks after finance, can change it.
        </p>
      </Panel>
    );
  }
  return (
    <>
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {saved && (
          <div role="status">
            <Notice tone="success" title="Saved">
              Next, <Link to={ACCOUNTS_SETTINGS_PATH}>choose where each part goes</Link> and check
              the <Link to={ACCOUNTS_LAYOUT_PATH}>layout of the file</Link>.
            </Notice>
          </div>
        )}
        <Panel title="Accounts and banks">
          <p className="text-body text-muted">
            Put one to a line: the code, a comma, then the name, such as 4000, Grants awarded. Two
            columns copied from a spreadsheet work too. If your package goes by names alone, put
            only the name. You need the accounts that grants, payments, money owed and gifts go to,
            not every one you have.
          </p>
          <CodesField
            id="accounts"
            label="Accounts"
            fill="Take the accounts from a CSV file"
            hint={`Up to ${count(MAX_CODES, 'code')}.`}
            rows={12}
            value={draft.accounts}
            error={form.errorFor('accounts')}
            onChange={(accounts) => {
              change({ accounts });
            }}
          />
          <FormField
            id="banks"
            label="Bank accounts"
            hint="The same way, one to a line: the ones grants are paid from."
            error={form.errorFor('banks')}
          >
            <Textarea
              rows={3}
              value={draft.banks}
              spellCheck={false}
              onChange={(event) => {
                change({ banks: event.currentTarget.value });
              }}
            />
          </FormField>
          <FormField
            id="currency"
            label="Currency your accounts are kept in"
            hint="Records in any other currency are held, because a journal has no rate of its own."
            error={form.errorFor('currency')}
          >
            <Select
              value={draft.currency}
              onChange={(event) => {
                change({ currency: event.currentTarget.value });
              }}
            >
              {currencies.map((code) => (
                <option key={code} value={code}>
                  {currencyName(currencyOf(code))}
                </option>
              ))}
            </Select>
          </FormField>
        </Panel>
        <Panel title="Categories">
          <p className="text-body text-muted">
            What else your package sorts a line by, such as a department, a class, a cost centre or
            a tracking category. Leave this empty if it uses none. You match programmes and funds to
            them in the settings.
          </p>
          {draft.categories.map((category, at) => {
            const field = `categories.${String(at)}`;
            const name = category.name.trim() === '' ? `Category ${String(at + 1)}` : category.name;
            return (
              <fieldset
                key={category.key}
                className="flex flex-col gap-4 rounded-md border border-divider p-4"
              >
                <legend className="px-1 text-body font-medium text-ink">{name}</legend>
                <FormField
                  id={`${field}.name`}
                  label="Name"
                  hint="What your package calls it, such as Department."
                  error={form.errorFor(`${field}.name`)}
                >
                  <Input
                    value={category.name}
                    maxLength={100}
                    autoComplete="off"
                    onChange={(event) => {
                      changeCategory(category.key, { name: event.currentTarget.value });
                    }}
                  />
                </FormField>
                <CodesField
                  id={`${field}.options`}
                  label={`Options of ${name}`}
                  fill={`Take the options of ${name} from a CSV file`}
                  hint="One to a line, the code then the name."
                  rows={5}
                  value={category.text}
                  error={form.errorFor(`${field}.options`)}
                  onChange={(text) => {
                    changeCategory(category.key, { text });
                  }}
                />
                <div>
                  <Button
                    variant="quiet"
                    onClick={() => {
                      change({
                        categories: draft.categories.filter(({ key }) => key !== category.key),
                      });
                    }}
                  >
                    Remove {name}
                  </Button>
                </div>
              </fieldset>
            );
          })}
          {draft.categories.length < MAX_CODE_CATEGORIES && (
            <div>
              <Button
                onClick={() => {
                  made.current += 1;
                  change({
                    categories: [
                      ...draft.categories,
                      { key: `new-${String(made.current)}`, id: null, name: '', text: '' },
                    ],
                  });
                }}
              >
                Add a category
              </Button>
            </div>
          )}
        </Panel>
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save the codes
          </Button>
        </div>
      </form>
      {stepUp.dialog}
    </>
  );
}

export default function AccountsCodesPage() {
  const { state, retry } = useLoad(loadAccountsSettings);
  return (
    <PaymentsScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="The codes your accounts package knows its accounts by, for the file to use. Fairfold cannot read them from there, so keep this list up to date."
        breadcrumbs={[
          { label: 'Payments', to: PAYMENTS_PATH },
          { label: 'Your accounts package', to: ACCOUNTS_PATH },
          { label: TITLE },
        ]}
      />
      <WhenLoaded state={state} label="Loading your codes" retry={retry}>
        {({ overview, choices }) =>
          choices === null || (overview.link?.layout ?? null) === null ? (
            <NoFile />
          ) : (
            <Codes overview={overview} choices={choices} />
          )
        }
      </WhenLoaded>
    </PaymentsScreen>
  );
}
