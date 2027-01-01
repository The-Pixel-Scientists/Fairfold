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
  type AccountsSignIn,
  type AccountsSignInAnswer,
  type AccountsStep,
  type FinanceMessage,
  type FinanceRefusal,
} from '../../contracts/index.ts';
import {
  changesBetween,
  constraintOf,
  fieldProblem,
  financeDb,
  iso,
  tenantOf,
  type Args,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
} from '../context.ts';
import { NEVER } from '../last-changes.ts';
import { readOwedSettings } from '../owed-settings.ts';
import { currenciesOf } from '../requests.ts';
import type { PackageItem } from './coding.ts';
import { quickbooksAddress } from './quickbooks.ts';
import { mappingKey, openLink, readItems, readMappings, readState } from './state.ts';

const LINK = 'finance.accounts_link';

/** What a new link sends until someone chooses otherwise. */
const START: Omit<AccountsLinkSettings, 'startOn'> = {
  sends: ['payments', 'returns', 'repayments'],
  paymentsAs: 'spend',
  arriveAs: 'draft',
  journalId: null,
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
  journal_id: settings.journalId,
});

/** The account chosen for each purpose, a line for each, as the log can keep them: "bank: 1200". */
const accountLines = (chosen: AccountsLinkSettings['accounts']): string[] =>
  Object.entries(chosen).flatMap(([purpose, code]) =>
    code === null ? [] : [`${purpose}: ${code}`],
  );

/** The company in the name an app signs in as, and the entity in it, where a package has one. */
const companyIn = (signInAs: string | null): string => {
  const [who = '', ...entity] = (signInAs ?? '').toLowerCase().split('|');
  return [who.split('@').at(-1), ...entity].join('|');
};

/** Every column a member's sign-in to the package is kept in, emptied. */
const NO_SIGN_IN = {
  sealed_sign_in: null,
  sign_in_key_version: null,
  sign_in_until: null,
} as const;

function stepsFor({ package: key, signedIn, refreshedAt, settings }: AccountsLink): AccountsStep[] {
  const { sends, accounts } = settings;
  const { journals, file, signsIn, picksJournal } = accountsPackages[key];
  const has = (...some: AccountsLinkSettings['sends']) => some.some((one) => sends.includes(one));
  const steps: AccountsStep[] = [];
  // Until there are codes there is nothing to choose from.
  if (file && refreshedAt === null) return ['codes'];
  if (signsIn && !signedIn) return ['sign_in'];
  if (sends.length === 0) steps.push('sends');
  if (accounts.grants === null && has('awards', 'payments', 'returns', 'repayments')) {
    steps.push('grants_account');
  }
  if (accounts.payable === null && has('awards')) steps.push('payable_account');
  if (accounts.bank === null && has('payments', 'returns', 'repayments', 'owed', 'income')) {
    steps.push('bank_account');
  }
  if (journals && accounts.receivable === null && has('owed')) steps.push('receivable_account');
  if (picksJournal && settings.journalId === null) steps.push('journal');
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

  /** What links that ended sent to real accounts, so that a new one can start after it. */
  async function sentBefore(tx: Tx): Promise<AccountsOverview['before']> {
    const { sent, last } = await financeDb(tx)
      .selectFrom('finance.accounts_record as record')
      .innerJoin(`${LINK} as link`, 'link.id', 'record.link_id')
      .where('link.status', '=', 'ended')
      .where('link.package', '<>', 'practice')
      .where('link.test_company', '=', false)
      .where('record.status', '=', 'sent')
      .select((eb) => [
        eb.fn.countAll<string>().as('sent'),
        eb.cast<string | null>(eb.fn.max('record.dated'), 'text').as('last'),
      ])
      .executeTakeFirstOrThrow();
    return last === null ? null : { sent: Number(sent), lastDated: last };
  }

  async function overview(tx: Tx): Promise<AccountsOverview> {
    const canKeepCredentials = accounts.seal !== undefined;
    const currencies = await currenciesOf(tx);
    const returnTo = await accounts.returnTo(tx);
    const link = await openLink(tx);
    if (link === null) {
      return {
        link,
        returnTo,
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
        before: await sentBefore(tx),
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
      returnTo,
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
      before: null,
    };
  }

  const refresh = (tx: Tx, context: FinanceContext, linkId: string) =>
    accounts.queue(tx, context, { linkId, task: 'refresh', tries: 0 });

  /** The credentials as they are kept, sealed for this link alone. */
  async function sealed(
    tx: Tx,
    linkId: string,
    { accountName, secret, signInAs }: AccountsCredentials,
  ) {
    if (accounts.seal === undefined) throw refuse('accountsNotSetUp');
    const { sealed: value, keyVersion } = accounts.seal(
      { tenantId: await tenantOf(tx), linkId },
      secret,
    );
    return {
      account_name: accountName,
      sealed_secret: value,
      key_version: keyVersion,
      sign_in_as: signInAs,
    };
  }

  async function createAccountsLink({
    tx,
    context,
    input: { body },
  }: Args<{ body: AccountsLinkInput }>): Promise<AccountsOverview> {
    if ((await openLink(tx, true)) !== null) throw refuse('accountsLinked');
    const id = deps.newId();
    const credentials =
      'secret' in body
        ? await sealed(tx, id, { ...body, signInAs: 'signInAs' in body ? body.signInAs : null })
        : {};
    // There is nobody to connect to, so a file's link works from the start.
    const file =
      body.package === 'file'
        ? {
            status: 'working',
            organisation_currency: body.currency,
            file_layout: JSON.stringify(startingLayout(body.layout)),
          }
        : {
            // Sage Intacct does not say which currency its accounts are kept in.
            ...('currency' in body ? { organisation_currency: body.currency } : {}),
            ...('testCompany' in body ? { test_company: body.testCompany } : {}),
          };
    const { drafts, file: isFile, signsIn } = accountsPackages[body.package];
    const { accounts: chosen, ...settings } = columnsOf({
      ...START,
      // One that takes no drafts is sent records ready to use. A file says nothing of it.
      ...(drafts || isFile ? {} : { arriveAs: 'approved' }),
      startOn: body.startOn,
    });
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
    // There is nothing to ask of a file, nor of a package that no one has signed in to.
    if (!isFile && !signsIn) await refresh(tx, context, id);
    return overview(tx);
  }

  async function setAccountsCredentials({
    tx,
    context,
    input: { body },
  }: Args<{ body: AccountsCredentials }>): Promise<AccountsOverview> {
    const link = await linked(tx, true);
    const { credentials, signsIn, userLabel } = accountsPackages[link.package];
    if (!credentials) throw refuse('accountsNoLink');
    if ((userLabel === '') !== (body.signInAs === null)) {
      throw field('signInAs', financeMessages.accountsSignInAs);
    }
    // Its accounts and what was sent are one company's. Another user of the same one may take over.
    if (link.refreshedAt !== null && companyIn(link.signInAs) !== companyIn(body.signInAs)) {
      throw refuse('accountsOtherCompany');
    }
    // A sign-in is to one app, so another app's client ID needs a new one.
    const signedOut = signsIn && link.accountName !== body.accountName;
    await financeDb(tx)
      .updateTable(LINK)
      .set({
        ...(await sealed(tx, link.id, body)),
        ...(signedOut ? NO_SIGN_IN : {}),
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
        ...(link.signInAs === body.signInAs
          ? {}
          : { [`${LINK}.sign_in_as`]: { before: link.signInAs, after: body.signInAs } }),
      },
    });
    if (!signsIn || (link.signedIn && !signedOut)) await refresh(tx, context, link.id);
    return overview(tx);
  }

  /** The open link to a package that a member signs in to, and what seals that. */
  async function signsInTo(tx: Tx) {
    const link = await linked(tx, true);
    if (!accountsPackages[link.package].signsIn || link.accountName === null) {
      throw refuse('accountsNoSignIn');
    }
    const { signIn } = accounts;
    if (signIn === undefined) throw refuse('accountsNotSetUp');
    const place = { tenantId: await tenantOf(tx), linkId: link.id };
    const { company_id: companyId, signed_in_at: lastAt } = await financeDb(tx)
      .selectFrom(LINK)
      .select(['company_id', 'signed_in_at'])
      .where('id', '=', link.id)
      .executeTakeFirstOrThrow();
    return { link, clientId: link.accountName, signIn, place, companyId, lastAt };
  }

  /** Where to send this member to sign in, with a note only they can come back with. */
  async function startAccountsSignIn({ tx, context }: Args<unknown>): Promise<AccountsSignIn> {
    const { clientId, signIn, place, lastAt } = await signsInTo(tx);
    const state = signIn.note(place, { memberId: context.membership.id, lastAt });
    return { address: quickbooksAddress(clientId, await accounts.returnTo(tx), state) };
  }

  /** Keeps the code the member came back with. The worker swaps it for tokens. */
  async function finishAccountsSignIn({
    tx,
    context,
    input: { body },
  }: Args<{ body: AccountsSignInAnswer }>): Promise<AccountsOverview> {
    const { link, signIn, place, companyId: before, lastAt } = await signsInTo(tx);
    // A page opened again brings back a code that is spent, which must not replace a sign-in that works.
    if (!signIn.isNote(place, { memberId: context.membership.id, lastAt }, body.state)) {
      throw refuse('accountsSignInOld');
    }
    // Its accounts and what was sent are one company's. Another needs a link of its own.
    if (link.refreshedAt !== null && before !== null && before !== body.companyId) {
      throw refuse('accountsOtherCompany');
    }
    const kept = signIn.seal(
      place,
      JSON.stringify({ code: body.code, returnTo: await accounts.returnTo(tx) }),
    );
    await financeDb(tx)
      .updateTable(LINK)
      .set((eb) => ({
        company_id: body.companyId,
        sealed_sign_in: kept.sealed,
        sign_in_key_version: kept.keyVersion,
        sign_in_until: null,
        signed_in_at: eb.fn<Date>('now', []),
        signed_in_by: context.membership.id,
        status: 'new',
        problem: null,
        updated_by: context.membership.id,
      }))
      .where('id', '=', link.id)
      .execute();
    await context.audit.record({
      action: 'finance.accounts_link.signed_in',
      entityId: link.id,
      changes: {
        [`${LINK}.company_id`]: { before, after: body.companyId },
        [`${LINK}.sealed_sign_in`]: {},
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
    const { journals, file, drafts, picksJournal } = accountsPackages[link.package];
    const checks: readonly [boolean, string, FinanceMessage][] = [
      // A journal is not a bill, and an invoice needs no account of its own.
      [!journals || body.paymentsAs === 'spend', 'paymentsAs', financeMessages.accountsAs],
      [drafts || file || body.arriveAs === 'approved', 'arriveAs', financeMessages.accountsAs],
      [
        holds(items, 'journal', body.journalId) && (picksJournal || body.journalId === null),
        'journalId',
        financeMessages.accountsJournal,
      ],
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
    const logged = (settings: AccountsLinkSettings) => ({
      ...columnsOf(settings),
      accounts: accountLines(settings.accounts),
    });
    const changes = changesBetween(LINK, logged(link.settings), logged(body));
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
        ...NO_SIGN_IN,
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
    const { file, signsIn } = accountsPackages[link.package];
    if (file) throw refuse('accountsIsFile');
    if (signsIn && !link.signedIn) throw refuse('accountsNotSignedIn');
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
        updatedAt: found?.updatedAt ?? iso(NEVER),
      };
    };
    return {
      updatedAt: link.refreshedAt ?? link.createdAt,
      accounts: of('account'),
      banks: of('bank'),
      journals: of('journal'),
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
      startAccountsSignIn,
      finishAccountsSignIn,
      setAccountsSettings,
      endAccountsLink,
      refreshAccountsLink,
      getAccountsChoices,
      setAccountsMapping,
    },
  };
}
