// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Setting up the link to the accounts package (ADR 0073): the package and
// its credentials, what is sent and where each part of it goes. A tenant
// has one link open at a time. Ending one deletes its credentials and keeps
// what was sent. Every change here needs the permission to manage it and a
// recent sign-in, which the routes check.

import {
  accountsPackages,
  financeMessages,
  financeRefusals,
  startingLayout,
  type AccountsChoices,
  type AccountsCredentials,
  type AccountsLink,
  type AccountsLinkInput,
  type AccountsLinkSettings,
  type AccountsMappingInput,
  type AccountsOverview,
  type AccountsStep,
  type FinanceMessage,
  type FinanceRefusal,
} from '../../contracts/index.ts';
import {
  changesBetween,
  constraintOf,
  fieldProblem,
  financeDb,
  tenantOf,
  type Args,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
} from '../context.ts';
import { readOwedSettings } from '../owed-settings.ts';
import { currenciesOf } from '../requests.ts';
import type { PackageItem } from './coding.ts';
import { mappingKey, openLink, readItems, readMappings, readState } from './state.ts';

const LINK = 'finance.accounts_link';

/** What a new link sends until someone chooses otherwise. */
const START: Omit<AccountsLinkSettings, 'startOn'> = {
  sends: ['payments', 'returns', 'repayments'],
  paymentsAs: 'spend',
  arriveAs: 'draft',
  accounts: {
    grants: null,
    work: null,
    payable: null,
    bank: null,
    returned: null,
    receivable: null,
    donations: null,
    gift_aid: null,
    fees: null,
  },
  donorsName: 'Donations',
  programmeCategoryId: null,
  fundCategoryId: null,
};

const columnsOf = (settings: AccountsLinkSettings) => ({
  start_on: settings.startOn,
  sends: settings.sends,
  payments_as: settings.paymentsAs,
  arrive_as: settings.arriveAs,
  accounts: settings.accounts,
  donors_name: settings.donorsName,
  programme_category_id: settings.programmeCategoryId,
  fund_category_id: settings.fundCategoryId,
});

function stepsFor({ package: key, refreshedAt, settings }: AccountsLink): AccountsStep[] {
  const { sends, accounts } = settings;
  const { journals } = accountsPackages[key];
  const has = (...some: AccountsLinkSettings['sends']) => some.some((one) => sends.includes(one));
  const steps: AccountsStep[] = [];
  // Until there are codes there is nothing to choose from.
  if (journals && refreshedAt === null) return ['codes'];
  if (sends.length === 0) steps.push('sends');
  if (accounts.grants === null && has('awards', 'payments', 'returns', 'repayments')) {
    steps.push('grants_account');
  }
  if (accounts.payable === null && has('awards')) steps.push('payable_account');
  if (accounts.bank === null && has('payments', 'returns', 'repayments', 'owed', 'income')) {
    steps.push('bank_account');
  }
  if (journals && accounts.receivable === null && has('owed')) steps.push('receivable_account');
  if (accounts.donations === null && has('income')) steps.push('donations_account');
  return steps;
}

export function linkHandlers(deps: FinanceDependencies) {
  const { accounts } = deps;
  const refuse = (reason: FinanceRefusal) => deps.refuse(409, financeRefusals[reason]);
  const field = fieldProblem(deps);

  /** The open link, or a refusal that there is none. */
  async function linked(tx: Tx, lock = false): Promise<AccountsLink> {
    const link = await openLink(tx, lock);
    if (link === null) throw refuse('accountsNoLink');
    return link;
  }

  async function overview(tx: Tx): Promise<AccountsOverview> {
    const canKeepCredentials = accounts.seal !== undefined;
    const currencies = await currenciesOf(tx);
    const link = await openLink(tx);
    if (link === null) {
      return {
        link,
        canKeepCredentials,
        currencies,
        steps: [],
        counts: {
          ready: 0,
          held: 0,
          waiting: 0,
          failed: 0,
          sent: 0,
          leftOut: 0,
          differs: 0,
          files: 0,
        },
        unmapped: 0,
      };
    }
    const state = await readState(deps, tx, link);
    const count = (status: string) =>
      state.records.filter((record) => record.status === status).length;
    const held = state.ready.filter(({ coded }) => coded.holds.length > 0).length;
    const { kinds } = await readOwedSettings(tx);
    const keys = [
      ...(await accounts.programmes(tx)).map(({ id }) => mappingKey('programme', id)),
      ...state.funds.map(({ id }) => mappingKey('fund', id)),
      ...kinds.filter((kind) => !kind.archived).map(({ key }) => mappingKey('owed_kind', key)),
    ];
    return {
      link,
      canKeepCredentials,
      currencies,
      steps: stepsFor(link),
      counts: {
        ready: state.ready.length - held,
        held,
        waiting: count('waiting'),
        failed: count('failed'),
        sent: count('sent'),
        leftOut: count('left_out'),
        differs: state.records.filter((record) => state.differenceOf(record) !== null).length,
        files: new Set(
          state.records.flatMap(({ status, fileId }) =>
            status === 'waiting' && fileId !== null ? [fileId] : [],
          ),
        ).size,
      },
      unmapped: keys.filter((key) => !state.mappings.has(key)).length,
    };
  }

  const refresh = (tx: Tx, context: FinanceContext, linkId: string) =>
    accounts.queue(tx, context, { linkId, task: 'refresh', tries: 0 });

  /** The credentials as they are kept, sealed for this link alone. */
  async function sealed(tx: Tx, linkId: string, { accountName, secret }: AccountsCredentials) {
    if (accounts.seal === undefined) throw refuse('accountsNotSetUp');
    const { sealed: value, keyVersion } = accounts.seal(
      { tenantId: await tenantOf(tx), linkId },
      secret,
    );
    return { account_name: accountName, sealed_secret: value, key_version: keyVersion };
  }

  async function createAccountsLink({
    tx,
    context,
    input: { body },
  }: Args<{ body: AccountsLinkInput }>): Promise<AccountsOverview> {
    if ((await openLink(tx, true)) !== null) throw refuse('accountsLinked');
    const id = deps.newId();
    const credentials = body.package === 'xero' ? await sealed(tx, id, body) : {};
    // There is nobody to connect to, so a file's link works from the start.
    const file =
      body.package === 'file'
        ? {
            status: 'working',
            organisation_currency: body.currency,
            file_layout: JSON.stringify(startingLayout(body.layout)),
          }
        : {};
    const { accounts: chosen, ...settings } = columnsOf({ ...START, startOn: body.startOn });
    try {
      await financeDb(tx)
        .insertInto(LINK)
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          id,
          package: body.package,
          ...credentials,
          ...file,
          start_on: settings.start_on,
          sends: settings.sends,
          payments_as: settings.payments_as,
          arrive_as: settings.arrive_as,
          accounts: JSON.stringify(chosen),
          donors_name: settings.donors_name,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .execute();
    } catch (error) {
      if (constraintOf(error) === 'accounts_link_open') throw refuse('accountsLinked');
      throw error;
    }
    await context.audit.record({
      action: 'finance.accounts_link.created',
      entityId: id,
      changes: {
        [`${LINK}.package`]: { after: body.package },
        [`${LINK}.start_on`]: { after: body.startOn },
      },
    });
    if (!accountsPackages[body.package].journals) await refresh(tx, context, id);
    return overview(tx);
  }

  async function setAccountsCredentials({
    tx,
    context,
    input: { body },
  }: Args<{ body: AccountsCredentials }>): Promise<AccountsOverview> {
    const link = await linked(tx, true);
    if (!accountsPackages[link.package].credentials) throw refuse('accountsNoLink');
    await financeDb(tx)
      .updateTable(LINK)
      .set({
        ...(await sealed(tx, link.id, body)),
        status: 'new',
        problem: null,
        updated_by: context.membership.id,
      })
      .where('id', '=', link.id)
      .execute();
    await context.audit.record({
      action: 'finance.accounts_link.credentials_changed',
      entityId: link.id,
      changes: {
        [`${LINK}.account_name`]: { before: link.accountName, after: body.accountName },
        [`${LINK}.sealed_secret`]: {},
      },
    });
    await refresh(tx, context, link.id);
    return overview(tx);
  }

  const holds = (items: readonly PackageItem[], kind: PackageItem['kind'], id: string | null) =>
    id === null || items.some((item) => item.kind === kind && item.id === id);

  async function setAccountsSettings({
    tx,
    context,
    input: { body },
  }: Args<{ body: AccountsLinkSettings }>): Promise<AccountsOverview> {
    const link = await linked(tx, true);
    const items = await readItems(tx, link.id);
    const { grants, work, payable, bank, returned, receivable, donations, gift_aid, fees } =
      body.accounts;
    const { journals } = accountsPackages[link.package];
    const checks: readonly [boolean, string, FinanceMessage][] = [
      // A journal is not a bill, and an invoice needs no account of its own.
      [!journals || body.paymentsAs === 'spend', 'paymentsAs', financeMessages.accountsAs],
      [
        holds(items, 'account', receivable) && (journals || receivable === null),
        'accounts.receivable',
        financeMessages.accountsCode,
      ],
      [holds(items, 'account', grants), 'accounts.grants', financeMessages.accountsCode],
      [holds(items, 'account', work), 'accounts.work', financeMessages.accountsCode],
      [holds(items, 'account', payable), 'accounts.payable', financeMessages.accountsCode],
      [holds(items, 'bank', bank), 'accounts.bank', financeMessages.accountsCode],
      [holds(items, 'account', returned), 'accounts.returned', financeMessages.accountsCode],
      [holds(items, 'account', donations), 'accounts.donations', financeMessages.accountsCode],
      [holds(items, 'account', gift_aid), 'accounts.gift_aid', financeMessages.accountsCode],
      [holds(items, 'account', fees), 'accounts.fees', financeMessages.accountsCode],
      [
        holds(items, 'category', body.programmeCategoryId),
        'programmeCategoryId',
        financeMessages.accountsCategory,
      ],
      [
        holds(items, 'category', body.fundCategoryId),
        'fundCategoryId',
        financeMessages.accountsCategory,
      ],
    ];
    for (const [fine, name, message] of checks) if (!fine) throw field(name, message);
    const changes = changesBetween(LINK, columnsOf(link.settings), columnsOf(body));
    if (Object.keys(changes).length > 0) {
      const { accounts: chosen, ...columns } = columnsOf(body);
      await financeDb(tx)
        .updateTable(LINK)
        .set({
          ...columns,
          accounts: JSON.stringify(chosen),
          updated_by: context.membership.id,
        })
        .where('id', '=', link.id)
        .execute();
      await context.audit.record({
        action: 'finance.accounts_link.changed',
        entityId: link.id,
        changes,
      });
    }
    return overview(tx);
  }

  async function endAccountsLink({ tx, context }: Args<unknown>): Promise<AccountsOverview> {
    const link = await linked(tx, true);
    await financeDb(tx)
      .updateTable(LINK)
      .set((eb) => ({
        status: 'ended',
        problem: null,
        sealed_secret: null,
        key_version: null,
        ended_at: eb.fn<Date>('now', []),
        ended_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where('id', '=', link.id)
      .execute();
    await context.audit.record({
      action: 'finance.accounts_link.ended',
      entityId: link.id,
      changes: { [`${LINK}.status`]: { before: link.status, after: 'ended' } },
    });
    return overview(tx);
  }

  /** Asks the package for its accounts and categories again, and gets a stopped link going. */
  async function refreshAccountsLink({ tx, context }: Args<unknown>): Promise<AccountsOverview> {
    const link = await linked(tx, true);
    if (accountsPackages[link.package].journals) throw refuse('accountsIsFile');
    if (link.status === 'stopped') {
      await financeDb(tx)
        .updateTable(LINK)
        .set({ status: 'new', problem: null, updated_by: context.membership.id })
        .where('id', '=', link.id)
        .execute();
      await context.audit.record({
        action: 'finance.accounts_link.changed',
        entityId: link.id,
        changes: {
          [`${LINK}.status`]: { before: 'stopped', after: 'new' },
          [`${LINK}.problem`]: { before: link.problem, after: null },
        },
      });
    }
    await refresh(tx, context, link.id);
    return overview(tx);
  }

  async function choices(tx: Tx, link: AccountsLink): Promise<AccountsChoices> {
    const items = await readItems(tx, link.id);
    const mappings = await readMappings(tx, link.id);
    const { kinds } = await readOwedSettings(tx);
    const { funds } = await accounts.funds(tx);
    const programmes = await accounts.programmes(tx);
    const of = (kind: PackageItem['kind'], parentId: string | null = null) =>
      items
        .filter((item) => item.kind === kind && item.parentId === parentId)
        .map(({ id, name, class: group, code = null }) => ({ id, name, class: group, code }));
    const mapping = (
      subject: AccountsMappingInput['subject'],
      key: string,
      name: string,
      code: string | null,
    ) => {
      const found = mappings.get(mappingKey(subject, key));
      return {
        subject,
        key,
        name,
        code,
        accountCode: found?.accountCode ?? null,
        incomeAccountCode: found?.incomeAccountCode ?? null,
        optionId: found?.optionId ?? null,
      };
    };
    return {
      accounts: of('account'),
      banks: of('bank'),
      categories: of('category').map((category) => ({
        ...category,
        options: of('option', category.id),
      })),
      mappings: [
        ...programmes.map(({ id, title }) => mapping('programme', id, title, null)),
        ...funds.map(({ id, name, code }) => mapping('fund', id, name, code)),
        ...kinds
          .filter((kind) => !kind.archived || mappings.has(mappingKey('owed_kind', kind.key)))
          .map(({ key, label }) => mapping('owed_kind', key, label, null)),
      ],
    };
  }

  const getAccountsChoices = async ({ tx }: Args<unknown>): Promise<AccountsChoices> =>
    choices(tx, await linked(tx));

  async function setAccountsMapping({
    tx,
    context,
    input: { body },
  }: Args<{ body: AccountsMappingInput }>): Promise<AccountsChoices> {
    const link = await linked(tx, true);
    const { subject, key, accountCode, incomeAccountCode, optionId } = body;
    const before = await choices(tx, link);
    const was = before.mappings.find((one) => one.subject === subject && one.key === key);
    if (was === undefined) throw field('key', financeMessages.accountsSubject);
    if (accountCode !== null && !before.accounts.some(({ id }) => id === accountCode)) {
      throw field('accountCode', financeMessages.accountsCode);
    }
    // Income goes to funds, so nothing else has an account for it.
    if (
      incomeAccountCode !== null &&
      (subject !== 'fund' || !before.accounts.some(({ id }) => id === incomeAccountCode))
    ) {
      throw field('incomeAccountCode', financeMessages.accountsCode);
    }
    const options = before.categories.flatMap((category) => category.options);
    if (optionId !== null && !options.some(({ id }) => id === optionId)) {
      throw field('optionId', financeMessages.accountsOption);
    }
    if (
      was.accountCode === accountCode &&
      was.incomeAccountCode === incomeAccountCode &&
      was.optionId === optionId
    ) {
      return before;
    }
    const table = 'finance.accounts_mapping';
    const db = financeDb(tx);
    let id: string;
    if (accountCode === null && incomeAccountCode === null && optionId === null) {
      ({ id } = await db
        .deleteFrom(table)
        .where('link_id', '=', link.id)
        .where('subject', '=', subject)
        .where('subject_key', '=', key)
        .returning('id')
        .executeTakeFirstOrThrow());
    } else {
      const values = {
        account_code: accountCode,
        income_account_code: incomeAccountCode,
        option_id: optionId,
        updated_by: context.membership.id,
      };
      ({ id } = await db
        .insertInto(table)
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          link_id: link.id,
          subject,
          subject_key: key,
          ...values,
        }))
        .onConflict((conflict) =>
          conflict.columns(['tenant_id', 'link_id', 'subject', 'subject_key']).doUpdateSet(values),
        )
        .returning('id')
        .executeTakeFirstOrThrow());
    }
    await context.audit.record({
      action: 'finance.accounts_mapping.changed',
      entityId: id,
      changes: {
        [`${table}.subject`]: { after: subject },
        [`${table}.subject_key`]: { after: key },
        [`${table}.account_code`]: { before: was.accountCode, after: accountCode },
        [`${table}.income_account_code`]: {
          before: was.incomeAccountCode,
          after: incomeAccountCode,
        },
        [`${table}.option_id`]: { before: was.optionId, after: optionId },
      },
    });
    return choices(tx, link);
  }

  return {
    linked,
    overview,
    choices,
    handlers: {
      getAccountsOverview: ({ tx }: Args<unknown>) => overview(tx),
      createAccountsLink,
      setAccountsCredentials,
      setAccountsSettings,
      endAccountsLink,
      refreshAccountsLink,
      getAccountsChoices,
      setAccountsMapping,
    },
  };
}
