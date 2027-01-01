// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where the link to the accounts package stands (ADR 0073). What belongs in
// the accounts is worked out from Fairfold's own records on every read and
// never stored: a record is ready when it stands here and nothing has been
// sent or left out for it. A record once sent is compared with what still
// stands here and with what the package last said, and any difference is
// shown for a member to settle. Nothing here acts on one.

import { funderToday } from '@pixel-scientists/db';
import { currencyOf } from '@pixel-scientists/domain/platform';

import {
  codedLinesSchema,
  keptSumsSchema,
  linkAccountsSchema,
  packageKeySchema,
  type CodedLine,
} from '../../contracts/accounts-kept.ts';
import {
  accountsLinkSettingsSchema,
  accountsPackages,
  fileLayoutSchema,
  isAccountsProblem,
  isJournalKind,
  type AccountsDifference,
  type AccountsKind,
  type AccountsLink,
  type AccountsLinkSettings,
  type AccountsProblem,
  type AccountsRecord,
  type LedgerStatus,
  type ReadyRecord,
  type RecordStatus,
} from '../../contracts/index.ts';
import {
  financeDb,
  iso,
  isoOrNull,
  type AccountsAward,
  type AccountsIncome,
  type AccountsProject,
  type AccountsFunds,
  type FinanceDependencies,
  type Tx,
} from '../context.ts';
import { readOwedSettings } from '../owed-settings.ts';
import {
  codeEntry,
  readableLines,
  incomeGoesTo,
  sourceKey,
  type Coded,
  type Entry,
  type FundPart,
  type Mapping,
  type PackageItem,
  type Setup,
} from './coding.ts';
import { cutTo } from './package.ts';

/** The source of a payment that is a grant's instalment. */
const INSTALMENT = { module: 'grants', kind: 'award_payment' } as const;
const GRANT = { module: 'grants', kind: 'award' } as const;

function linkQuery(tx: Tx) {
  return financeDb(tx)
    .selectFrom('finance.accounts_link')
    .select((eb) => [
      'id',
      'package',
      'account_name',
      'organisation_name',
      'organisation_currency',
      'status',
      'problem',
      eb.cast<string>('start_on', 'text').as('start_on'),
      'sends',
      'payments_as',
      'arrive_as',
      'accounts',
      'donors_name',
      'programme_category_id',
      'fund_category_id',
      'journal_id',
      'file_layout',
      'sign_in_as',
      'test_company',
      eb('sign_in_key_version', 'is not', null).as('signed_in'),
      'refreshed_at',
      'checked_at',
      'created_at',
      'settings_changed_at',
      'credentials_changed_at',
      'layout_changed_at',
    ])
    .where('status', '!=', 'ended');
}

/** The tenant's open link, locked where a change to it follows. */
export async function openLink(tx: Tx, lock = false): Promise<AccountsLink | null> {
  const row = await (lock ? linkQuery(tx).forUpdate() : linkQuery(tx)).executeTakeFirst();
  if (row === undefined) return null;
  const settings: AccountsLinkSettings = accountsLinkSettingsSchema.parse({
    startOn: row.start_on,
    sends: row.sends,
    paymentsAs: row.payments_as,
    arriveAs: row.arrive_as,
    accounts: linkAccountsSchema.parse(row.accounts),
    donorsName: row.donors_name,
    programmeCategoryId: row.programme_category_id,
    fundCategoryId: row.fund_category_id,
    journalId: row.journal_id,
  });
  return {
    id: row.id,
    package: packageKeySchema.parse(row.package),
    accountName: row.account_name,
    signInAs: row.sign_in_as,
    testCompany: row.test_company,
    signedIn: Boolean(row.signed_in),
    organisationName: row.organisation_name,
    organisationCurrency: row.organisation_currency,
    status: row.status as AccountsLink['status'],
    problem: problemOf(row.problem),
    refreshedAt: isoOrNull(row.refreshed_at),
    checkedAt: isoOrNull(row.checked_at),
    createdAt: iso(row.created_at),
    settingsUpdatedAt: iso(row.settings_changed_at),
    credentialsUpdatedAt: iso(row.credentials_changed_at),
    layoutUpdatedAt: iso(row.layout_changed_at),
    settings,
    layout: row.file_layout === null ? null : fileLayoutSchema.parse(row.file_layout),
  };
}

const problemOf = (code: string | null): AccountsProblem | null =>
  code === null ? null : isAccountsProblem(code) ? code : 'other';

export async function readItems(tx: Tx, linkId: string): Promise<PackageItem[]> {
  const rows = await financeDb(tx)
    .selectFrom('finance.accounts_item')
    .select(['kind', 'external_id', 'parent_id', 'name', 'class', 'code'])
    .where('link_id', '=', linkId)
    .orderBy('kind')
    .orderBy('code')
    // An account's id is its code. Nobody knows the others by their ids.
    .orderBy((eb) =>
      eb
        .case()
        .when('kind', 'in', ['category', 'option'])
        .then(eb.ref('name'))
        .else(eb.ref('external_id'))
        .end(),
    )
    .orderBy('external_id')
    .execute();
  return rows.map((row) => ({
    kind: row.kind as PackageItem['kind'],
    id: row.external_id,
    parentId: row.parent_id,
    name: row.name,
    class: row.class,
    code: row.code,
  }));
}

const mappingKey = (subject: string, key: string) => `${subject} ${key}`;

export async function readMappings(
  tx: Tx,
  linkId: string,
): Promise<ReadonlyMap<string, Mapping & { readonly updatedAt: string }>> {
  const rows = await financeDb(tx)
    .selectFrom('finance.accounts_mapping')
    .select([
      'subject',
      'subject_key',
      'account_code',
      'income_account_code',
      'option_id',
      'updated_at',
    ])
    .where('link_id', '=', linkId)
    .execute();
  return new Map(
    rows.map((row) => [
      mappingKey(row.subject, row.subject_key),
      {
        accountCode: row.account_code,
        incomeAccountCode: row.income_account_code,
        optionId: row.option_id,
        updatedAt: iso(row.updated_at),
      },
    ]),
  );
}

/** A record sent or left out, as it is kept, and what it is worked out against. */
export interface KeptRecord {
  readonly id: string;
  readonly kind: AccountsKind;
  readonly sourceId: string;
  readonly turn: number;
  readonly partyId: string | null;
  /** Whom income is shown from. Null on any other record. */
  readonly payerName: string | null;
  readonly number: string;
  readonly dated: string;
  readonly dueOn: string | null;
  readonly amountMinor: number;
  readonly currency: string;
  readonly down: boolean;
  readonly detail: string;
  readonly path: string | null;
  readonly lines: readonly CodedLine[];
  readonly settlesId: string | null;
  readonly status: RecordStatus;
  readonly reason: string;
  readonly problem: AccountsProblem | null;
  readonly problemDetail: string | null;
  readonly attempts: number;
  readonly externalId: string | null;
  readonly ledgerStatus: LedgerStatus | null;
  readonly ledgerPaidOn: string | null;
  readonly sentAt: Date | null;
  readonly checkedAt: Date | null;
  /** The file it is in, for a package that takes one. */
  readonly fileId: string | null;
  readonly putRightAt: Date | null;
  /** Which difference that was. */
  readonly putRightFor: AccountsDifference | null;
  /** What income had changed to by then, and what it was put right to. */
  readonly putRightTo: IncomeSums | null;
  readonly createdAt: Date;
  readonly createdBy: string;
}

/** Every record of the link, newest first, or those of one of its files. */
export async function readRecords(tx: Tx, linkId: string, fileId?: string): Promise<KeptRecord[]> {
  const rows = await financeDb(tx)
    .selectFrom('finance.accounts_record')
    .select((eb) => [
      'id',
      'kind',
      'source_id',
      'turn',
      'party_id',
      'payer_name',
      'number',
      eb.cast<string>('dated', 'text').as('dated'),
      eb.cast<string | null>('due_on', 'text').as('due_on'),
      'amount_minor',
      'currency',
      'down',
      'detail',
      'path',
      'lines',
      'settles_id',
      'status',
      'reason',
      'problem',
      'problem_detail',
      'attempts',
      'external_id',
      'ledger_status',
      eb.cast<string | null>('ledger_paid_on', 'text').as('ledger_paid_on'),
      'sent_at',
      'checked_at',
      'file_id',
      'put_right_at',
      'put_right_for',
      'put_right_to',
      'created_at',
      'created_by',
    ])
    .where('link_id', '=', linkId)
    .$if(fileId !== undefined, (query) => query.where('file_id', '=', fileId ?? null))
    .orderBy('dated', 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind as AccountsKind,
    sourceId: row.source_id,
    turn: row.turn,
    partyId: row.party_id,
    payerName: row.payer_name,
    number: row.number,
    dated: row.dated,
    dueOn: row.due_on,
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    down: row.down,
    detail: row.detail,
    path: row.path,
    lines: codedLinesSchema.parse(row.lines),
    settlesId: row.settles_id,
    status: row.status as RecordStatus,
    reason: row.reason,
    problem: problemOf(row.problem),
    problemDetail: row.problem_detail,
    attempts: row.attempts,
    externalId: row.external_id,
    ledgerStatus: row.ledger_status as LedgerStatus | null,
    ledgerPaidOn: row.ledger_paid_on,
    sentAt: row.sent_at,
    checkedAt: row.checked_at,
    fileId: row.file_id,
    putRightAt: row.put_right_at,
    putRightFor: row.put_right_for as AccountsDifference | null,
    putRightTo: row.put_right_to === null ? null : readSums(row.put_right_to),
    createdAt: row.created_at,
    createdBy: row.created_by,
  }));
}

/** Everything of Fairfold's own that a link's records are worked out from. */
export interface Facts {
  readonly today: string;
  readonly awards: readonly AccountsAward[];
  readonly projects: readonly AccountsProject[];
  readonly funds: AccountsFunds;
  readonly payments: Awaited<ReturnType<typeof readPayments>>;
  readonly owed: Awaited<ReturnType<typeof readOwed>>;
  readonly receipts: Awaited<ReturnType<typeof readReceipts>>;
  /** Null where Fundraising is off, so there is nothing to compare what was sent with. */
  readonly income: readonly AccountsIncome[] | null;
}

const readPayments = (tx: Tx) =>
  financeDb(tx)
    .selectFrom('finance.payment_request')
    .select((eb) => [
      'id',
      'payee_party_id',
      'amount_minor',
      'currency',
      'source_module',
      'source_kind',
      'source_id',
      'status',
      eb.cast<string>('due_on', 'text').as('due_on'),
      eb.cast<string | null>('paid_on', 'text').as('paid_on'),
      eb.cast<string | null>('returned_on', 'text').as('returned_on'),
      eb.cast<string>(eb.cast('requested_at', 'date'), 'text').as('requested_on'),
    ])
    .execute();

const readOwed = (tx: Tx) =>
  financeDb(tx)
    .selectFrom('finance.owed as o')
    .select((eb) => [
      'o.id',
      'o.reference',
      'o.payer_party_id',
      'o.kind_key',
      'o.amount_minor',
      'o.currency',
      eb.cast<string>('o.agreed_on', 'text').as('agreed_on'),
      'o.source_module',
      'o.source_kind',
      'o.source_id',
      'o.status',
      // The last of the dates agreed now, which is when all of it is due.
      eb
        .selectFrom('finance.owed_due as d')
        .innerJoin('finance.owed_plan as p', 'p.id', 'd.plan_id')
        .select((due) => due.cast<string>('d.due_on', 'text').as('due_on'))
        .whereRef('p.owed_id', '=', 'o.id')
        .orderBy('p.version', 'desc')
        .orderBy('d.due_on', 'desc')
        .limit(1)
        .as('due_on'),
    ])
    .execute();

const readReceipts = (tx: Tx) =>
  financeDb(tx)
    .selectFrom('finance.owed_receipt')
    .select((eb) => [
      'id',
      'owed_id',
      'amount_minor',
      eb.cast<string>('received_on', 'text').as('received_on'),
      'status',
      'linked_id',
    ])
    .execute();

/** Before any sum there is. */
const EVER = '0001-01-01';

/**
 * The income to send, from the link's start day, and what was sent before
 * the start day moved on. All of it is read only while some that was sent is
 * in neither and the accounts still have it: its own day may have gone back
 * further, and only what is truly gone from Fairfold is told as gone.
 */
async function readIncome(
  deps: FinanceDependencies,
  tx: Tx,
  startOn: string,
  records: readonly KeptRecord[],
): Promise<Facts['income']> {
  const sent = records.filter((record) => record.status === 'sent' && record.payerName !== null);
  const from = sent.reduce((first, { dated }) => (dated < first ? dated : first), startOn);
  const sums = await deps.accounts.income(tx, from);
  if (sums === null) return null;
  const read = new Set(sums.map(sumKey));
  const missing = sent.some(
    (record) =>
      record.putRightFor !== 'gone_here' &&
      record.ledgerStatus !== 'voided' &&
      record.ledgerStatus !== 'missing' &&
      !read.has(incomeKey(record)),
  );
  return missing ? deps.accounts.income(tx, EVER) : sums;
}

async function readFacts(
  deps: FinanceDependencies,
  tx: Tx,
  from: string,
  records: readonly KeptRecord[],
): Promise<Facts> {
  return {
    today: await funderToday(tx),
    awards: await deps.accounts.awards(tx),
    projects: await deps.accounts.projects(tx),
    funds: await deps.accounts.funds(tx),
    payments: await readPayments(tx),
    owed: await readOwed(tx),
    receipts: await readReceipts(tx),
    income: await readIncome(deps, tx, from, records),
  };
}

/** What a sum is in the accounts: money in, money out, or nothing at the bank, as where refunds and fees took all of it. */
const incomeKind = ({ netMinor }: AccountsIncome): AccountsKind =>
  netMinor > 0 ? 'income' : netMinor < 0 ? 'income_back' : 'income_even';

const incomeKey = ({ kind, sourceId }: Pick<KeptRecord, 'kind' | 'sourceId'>): string =>
  `${kind} ${sourceId}`;

const sumKey = (sum: AccountsIncome): string =>
  incomeKey({ kind: incomeKind(sum), sourceId: sum.id });

const cut = (words: string): string => cutTo(words.trim(), 300);

/** Beside an award that has an instalment waiting on a condition: the accounts hold only what is owed whatever happens. */
export const LEAVES_OUT_CONDITIONAL =
  'Only what you are bound to pay: the part that depends on a condition is left out until it is met.';

/** Everything that stands in Fairfold and has not been sent or left out, in the order it happened. */
export function entriesOf(
  facts: Facts,
  settings: AccountsLinkSettings,
  records: readonly KeptRecord[],
  kindLabels: ReadonlyMap<string, string>,
): Entry[] {
  const { startOn } = settings;
  const sends = new Set(settings.sends);
  const kept = Map.groupBy(records, (record) => record.kind);
  const recordsOf = (kind: AccountsKind) =>
    Map.groupBy(kept.get(kind) ?? [], (record) => record.sourceId);
  const awardRecords = recordsOf('award');
  const billOf = recordsOf('bill');
  const invoiceOf = recordsOf('owed');
  const sentFor = new Set(records.map((record) => `${record.kind} ${record.sourceId}`));

  const awardById = new Map(facts.awards.map((award) => [award.id, award]));
  const awardOfInstalment = new Map(
    facts.awards.flatMap((award) => award.instalmentIds.map((id) => [id, award] as const)),
  );
  const partsOf = (total: number, ...ids: (string | undefined)[]): FundPart[] => {
    const parts = ids
      .map((id) => (id === undefined ? undefined : facts.funds.parts.get(id)))
      .find((found) => found !== undefined && found.length > 0);
    if (parts === undefined) return [];
    const drawn = parts.reduce((sum, part) => sum + part.amountMinor, 0);
    // The part of an award no fund has been chosen for goes where grants as a whole go.
    return drawn < total ? [...parts, { fundId: null, amountMinor: total - drawn }] : [...parts];
  };
  /** Sent from the grant tool's own award, for a payment or for money back on one. */
  const fromAward = (award: AccountsAward | undefined, instalmentId?: string) => ({
    programmeId: award?.programme.id ?? null,
    funds:
      award === undefined
        ? []
        : instalmentId !== undefined && facts.funds.parts.has(instalmentId)
          ? partsOf(0, instalmentId)
          : partsOf(award.liabilityMinor, award.id),
    detail: cut(award?.programme.title ?? ''),
    path: award === undefined ? null : `/grants/${award.id}`,
  });

  const projectOfPayment = new Map(
    facts.projects.flatMap((project) => project.paymentIds.map((id) => [id, project] as const)),
  );
  /** Sent from a payment for the organisation's own work, by the project it is for. */
  const fromWork = (paymentId: string) => {
    const project = projectOfPayment.get(paymentId);
    return {
      programmeId: null,
      funds: facts.funds.parts.has(paymentId)
        ? partsOf(0, paymentId)
        : partsOf(project?.amountMinor ?? 0, project?.id),
      detail: cut(project?.name ?? ''),
      path: project === undefined ? null : `/activities/projects/${project.id}`,
      to: 'work' as const,
    };
  };

  const entries: Entry[] = [];
  const add = (
    entry: Omit<Entry, 'turn' | 'down' | 'dueOn' | 'settles' | 'payerName'> & Partial<Entry>,
  ) => {
    entries.push({ turn: 1, down: false, dueOn: null, settles: null, payerName: null, ...entry });
  };

  if (sends.has('awards')) {
    for (const award of facts.awards) {
      if (award.awardedOn < startOn) continue;
      const turns = awardRecords.get(award.id) ?? [];
      const told = turns.reduce(
        (sum, record) => sum + (record.down ? -record.amountMinor : record.amountMinor),
        0,
      );
      const change = award.liabilityMinor - told;
      if (change === 0) continue;
      // Turn 1 is the award itself, and is taken again if that was put back on
      // the list while a change to it stands. What comes after is a change.
      const first = !turns.some((record) => record.turn === 1);
      add({
        kind: 'award',
        sourceId: award.id,
        turn: first ? 1 : turns.reduce((most, record) => Math.max(most, record.turn), 0) + 1,
        partyId: award.payeeId,
        dated: first ? award.awardedOn : facts.today,
        amountMinor: Math.abs(change),
        currency: award.currency,
        down: change < 0,
        ...fromAward(award),
        // The figure is lower than the award every other screen shows, so the record says why.
        ...(award.contingentMinor > 0 && {
          detail: cut(`${award.programme.title}. ${LEAVES_OUT_CONDITIONAL}`),
        }),
        to: 'cost',
      });
    }
  }

  for (const payment of facts.payments) {
    const instalment =
      payment.source_module === INSTALMENT.module && payment.source_kind === INSTALMENT.kind;
    const award = instalment ? awardOfInstalment.get(payment.source_id) : undefined;
    const common = {
      sourceId: payment.id,
      partyId: payment.payee_party_id,
      amountMinor: Number(payment.amount_minor),
      currency: payment.currency,
      ...(instalment
        ? {
            ...fromAward(award, payment.source_id),
            to: sends.has('awards') ? ('payable' as const) : ('cost' as const),
          }
        : fromWork(payment.source_id)),
    };
    const paid = payment.paid_on !== null && payment.paid_on >= startOn;
    const bills = billOf.get(payment.id) ?? [];
    if (sends.has('payments')) {
      const billed =
        settings.paymentsAs === 'bill' &&
        !sentFor.has(`payment ${payment.id}`) &&
        (payment.status === 'paid' || payment.status === 'returned'
          ? paid
          : payment.status !== 'cancelled' && payment.requested_on >= startOn);
      if (billed && bills.length === 0) {
        add({ kind: 'bill', ...common, dated: payment.requested_on, dueOn: payment.due_on });
      }
      if (paid && payment.paid_on !== null && !sentFor.has(`payment ${payment.id}`)) {
        const bill = bills[0];
        add({
          kind: 'payment',
          ...common,
          dated: payment.paid_on,
          settles:
            bill?.status === 'sent'
              ? { recordId: bill.id }
              : bill !== undefined || settings.paymentsAs === 'bill'
                ? 'bill_first'
                : null,
        });
      }
    }
    if (
      sends.has('returns') &&
      payment.status === 'returned' &&
      payment.returned_on !== null &&
      payment.returned_on >= startOn &&
      !sentFor.has(`return ${payment.id}`)
    ) {
      add({ kind: 'return', ...common, dated: payment.returned_on });
    }
  }

  // Money that came in for something owed is sent as that, and not again as the grant's repayment.
  const throughOwed = new Set(
    facts.receipts
      .filter(
        (receipt) =>
          receipt.linked_id !== null &&
          (sends.has('owed') || sentFor.has(`owed_receipt ${receipt.id}`)),
      )
      .map((receipt) => receipt.linked_id),
  );
  if (sends.has('repayments')) {
    for (const award of facts.awards) {
      for (const repayment of award.repayments) {
        if (repayment.receivedOn < startOn || throughOwed.has(repayment.id)) continue;
        if (sentFor.has(`repayment ${repayment.id}`)) continue;
        add({
          kind: 'repayment',
          sourceId: repayment.id,
          partyId: award.payeeId,
          dated: repayment.receivedOn,
          amountMinor: repayment.amountMinor,
          currency: award.currency,
          ...fromAward(award),
          to: 'returned',
        });
      }
    }
  }

  if (sends.has('owed')) {
    const paidSome = new Set(
      facts.receipts.flatMap((one) => (one.status === 'recorded' ? [one.owed_id] : [])),
    );
    const owedById = new Map(facts.owed.map((owed) => [owed.id, owed]));
    const commonOf = (owed: (typeof facts.owed)[number]) => {
      const award =
        owed.source_module === GRANT.module && owed.source_kind === GRANT.kind
          ? awardById.get(owed.source_id ?? '')
          : undefined;
      const { programmeId, funds } = fromAward(award);
      return {
        partyId: owed.payer_party_id,
        currency: owed.currency,
        programmeId,
        funds,
        detail: cut(`${kindLabels.get(owed.kind_key) ?? owed.kind_key} ${owed.reference}`),
        path: `/payments/owed/${owed.id}`,
        to: { owedKind: owed.kind_key },
      };
    };
    for (const owed of facts.owed) {
      if (owed.agreed_on < startOn || owed.status === 'cancelled' || invoiceOf.has(owed.id)) {
        continue;
      }
      const common = commonOf(owed);
      // Written off before it was sent, it is no income and nobody owes it (#1143). Where some
      // of it came in, the money needs its invoice, which says that the rest was written off.
      const writtenOff = owed.status === 'written_off';
      if (writtenOff && !paidSome.has(owed.id)) continue;
      add({
        kind: 'owed',
        sourceId: owed.id,
        ...common,
        ...(writtenOff ? { detail: cut(`${common.detail}, rest written off`) } : {}),
        dated: owed.agreed_on,
        dueOn: owed.due_on,
        amountMinor: Number(owed.amount_minor),
      });
    }
    for (const receipt of facts.receipts) {
      const owed = owedById.get(receipt.owed_id);
      if (
        owed === undefined ||
        receipt.status !== 'recorded' ||
        receipt.received_on < startOn ||
        sentFor.has(`owed_receipt ${receipt.id}`) ||
        (receipt.linked_id !== null && sentFor.has(`repayment ${receipt.linked_id}`))
      ) {
        continue;
      }
      const invoice = invoiceOf.get(owed.id)?.[0];
      add({
        kind: 'owed_receipt',
        sourceId: receipt.id,
        ...commonOf(owed),
        dated: receipt.received_on,
        amountMinor: Number(receipt.amount_minor),
        settles:
          invoice?.status === 'sent'
            ? { recordId: invoice.id }
            : invoice === undefined && owed.agreed_on < startOn
              ? // What was agreed before the link began is in the accounts already.
                null
              : 'invoice_first',
      });
    }
  }

  if (sends.has('income')) {
    for (const sum of facts.income ?? []) {
      const kind = incomeKind(sum);
      if (sum.arrivedOn < startOn || sum.lines.length === 0) continue;
      if (sentFor.has(sumKey(sum))) continue;
      add({
        kind,
        sourceId: sum.id,
        partyId: null,
        payerName: cutTo(sum.payer ?? settings.donorsName, 200),
        dated: sum.arrivedOn,
        // Where nothing reached the bank, it is what came in and went again.
        amountMinor:
          Math.abs(sum.netMinor) ||
          sum.lines.reduce((all, line) => (line.out ? all : all + line.amountMinor), 0),
        currency: sum.currency,
        programmeId: null,
        funds: [],
        detail: cut(sum.reference === null ? sum.label : `${sum.label} ${sum.reference}`),
        path: sum.path,
        to: { income: sum.lines },
      });
    }
  }

  return entries.toSorted((a, b) =>
    a.dated === b.dated ? (sourceKey(a) < sourceKey(b) ? -1 : 1) : a.dated < b.dated ? -1 : 1,
  );
}

/** What some income comes to: its currency, its day and its amount for each fund, money in above nothing. */
export interface IncomeSums {
  readonly currency: string;
  readonly on: string;
  /** By fund id, and by nothing where none was chosen. */
  readonly funds: ReadonlyMap<string, number>;
}

/** Adds the amounts of the same key together, and leaves out what came to nothing. */
function added(parts: Iterable<readonly [key: string, amountMinor: number]>): Map<string, number> {
  const sums = new Map<string, number>();
  for (const [key, minor] of parts) sums.set(key, (sums.get(key) ?? 0) + minor);
  return new Map(
    [...sums].filter(([, minor]) => minor !== 0).toSorted(([a], [b]) => (a < b ? -1 : 1)),
  );
}

const sumsOf = (sum: AccountsIncome): IncomeSums => ({
  currency: sum.currency,
  on: sum.arrivedOn,
  funds: added(
    sum.lines.map(({ fundId, amountMinor, out }) => [
      fundId ?? '',
      out ? -amountMinor : amountMinor,
    ]),
  ),
});

/** The same of what was sent for it. */
function sentSums(record: KeptRecord, journals: boolean): IncomeSums {
  // Money in is above nothing where a package's bank entry had it so, and a credit in a journal.
  const credit = journals || isJournalKind(record.kind) || record.kind === 'income_back';
  return {
    currency: record.currency,
    on: record.dated,
    funds: added(
      record.lines
        .filter((line) => !line.bank)
        .map(({ fundId, amountMinor }) => [fundId ?? '', credit ? -amountMinor : amountMinor]),
    ),
  };
}

/** As a record keeps them, to be compared with what the income comes to later. */
export const keptSums = ({ currency, on, funds }: IncomeSums): string =>
  JSON.stringify({ currency, on, funds: [...funds] });

const readSums = (kept: string): IncomeSums => {
  const { funds, ...sums } = keptSumsSchema.parse(JSON.parse(kept));
  return { ...sums, funds: new Map(funds) };
};

/** Where a record that was sent and what stands in Fairfold now disagree. */
export function differencesIn(
  facts: Facts,
  records: readonly KeptRecord[],
  /** Whether the package takes journals alone. */
  journals: boolean,
  /** Where a fund's income goes in the accounts, or that of none, in words only to be compared. */
  goesTo: (fundId: string | null) => string,
): Pick<AccountsState, 'differenceOf' | 'sumsNow' | 'changeIn'> {
  const payments = new Map(facts.payments.map((payment) => [payment.id, payment]));
  const owed = new Map(facts.owed.map((one) => [one.id, one.status]));
  const receipts = new Map(facts.receipts.map((receipt) => [receipt.id, receipt.status]));
  const repayments = new Set(
    facts.awards.flatMap((award) => award.repayments.map((repayment) => repayment.id)),
  );
  const settled = new Set(records.map((record) => record.settlesId));
  const income = new Map(facts.income?.map((sum) => [sumKey(sum), sumsOf(sum)]));
  const sumsNow = (record: KeptRecord): IncomeSums | null => income.get(incomeKey(record)) ?? null;

  // Two funds that go to the same place in the accounts are one there.
  const inAccounts = ({ currency, on, funds }: IncomeSums): string =>
    JSON.stringify([
      currency,
      on,
      ...added([...funds].map(([fundId, minor]) => [goesTo(fundId === '' ? null : fundId), minor])),
    ]);
  const alike = (one: IncomeSums, other: IncomeSums) => inAccounts(one) === inAccounts(other);

  const stands = (record: KeptRecord): boolean => {
    const { kind, sourceId } = record;
    const payment = payments.get(sourceId)?.status;
    switch (kind) {
      case 'award':
        return true;
      case 'bill':
        return payment !== undefined && payment !== 'cancelled';
      case 'payment':
        return payment === 'paid' || payment === 'returned';
      case 'return':
        return payment === 'returned';
      case 'repayment':
        // With the grant tool off there is nothing to compare it with.
        return facts.awards.length === 0 || repayments.has(sourceId);
      case 'owed':
        return owed.get(sourceId) !== 'cancelled';
      case 'owed_receipt':
        return receipts.get(sourceId) === 'recorded';
      case 'income':
      case 'income_back':
      case 'income_even':
        return facts.income === null || sumsNow(record) !== null;
    }
  };

  /** What has changed since it was sent, whatever was put right after. */
  const changed = (record: KeptRecord): AccountsDifference | null => {
    if (record.status !== 'sent') return null;
    const there = record.ledgerStatus;
    const gone = there === 'voided' || there === 'missing';
    if (!stands(record)) return gone ? null : 'gone_here';
    if (gone) return 'voided_there';
    const sums = sumsNow(record);
    if (sums !== null && !alike(sums, sentSums(record, journals))) return 'changed_here';
    if (record.kind === 'owed' && owed.get(record.sourceId) === 'written_off' && there !== 'paid') {
      return 'written_off_here';
    }
    if (record.kind === 'bill' && there === 'paid' && !settled.has(record.id)) {
      const status = payments.get(record.sourceId)?.status;
      if (status !== 'paid' && status !== 'returned') return 'paid_there';
    }
    return null;
  };

  const differenceOf = (record: KeptRecord): AccountsDifference | null => {
    const { putRightFor, ledgerStatus: there } = record;
    // A correction in the accounts that voids what was sent leaves nothing to undo.
    if (
      putRightFor !== null &&
      (there === 'voided' || there === 'missing') &&
      (!stands(record) || owed.get(record.sourceId) === 'written_off')
    ) {
      return null;
    }
    const now = changed(record);
    // With Fundraising off there is nothing to say whether income still is what it was put right to.
    if (now === null && facts.income === null && record.kind.startsWith('income')) return null;
    // The accounts are as they were sent, unless they were corrected since.
    if (putRightFor === null || putRightFor === 'back_here') return now;
    if (now !== putRightFor) return now ?? 'back_here';
    // Income can change again, to something else than it was put right to.
    const sums = sumsNow(record);
    const { putRightTo } = record;
    return sums !== null && putRightTo !== null && !alike(sums, putRightTo) ? now : null;
  };

  const changeIn = (record: KeptRecord): AccountsChange | null => {
    const now = sumsNow(record);
    if (now === null || differenceOf(record) !== 'changed_here') return null;
    return { was: record.putRightTo ?? sentSums(record, journals), now };
  };
  return { differenceOf, sumsNow, changeIn };
}

export interface ReadyEntry {
  readonly entry: Entry;
  readonly coded: Coded;
}

/** What the accounts have for some income, and what it comes to now. */
interface AccountsChange {
  readonly was: IncomeSums;
  readonly now: IncomeSums;
}

/** The link with everything worked out for it, read once for a request. */
export interface AccountsState {
  readonly link: AccountsLink;
  readonly items: readonly PackageItem[];
  readonly mappings: ReadonlyMap<string, Mapping>;
  readonly records: readonly KeptRecord[];
  readonly ready: readonly ReadyEntry[];
  readonly funds: AccountsFunds['funds'];
  /** The number of each file made, by its id. */
  readonly files: ReadonlyMap<string, number>;
  readonly differenceOf: (record: KeptRecord) => AccountsDifference | null;
  /** What the income a record was sent for comes to now. Null for anything else, or where it is gone. */
  readonly sumsNow: (record: KeptRecord) => IncomeSums | null;
  /** What changed in some income, where `differenceOf` says it did. */
  readonly changeIn: (record: KeptRecord) => AccountsChange | null;
}

/**
 * Reads it all. `but` leaves one record out of what was sent, which is how
 * a refused one is worked out again.
 */
export async function readState(
  deps: FinanceDependencies,
  tx: Tx,
  link: AccountsLink,
  but?: string,
): Promise<AccountsState> {
  const items = await readItems(tx, link.id);
  const mappings = await readMappings(tx, link.id);
  const records = await readRecords(tx, link.id);
  const facts = await readFacts(deps, tx, link.settings.startOn, records);
  const { kinds } = await readOwedSettings(tx);
  const { journals, oneCurrency, picksJournal } = accountsPackages[link.package];
  const files = await financeDb(tx)
    .selectFrom('finance.accounts_file')
    .select(['id', 'number'])
    .where('link_id', '=', link.id)
    .execute();
  const setup: Setup = {
    settings: link.settings,
    currency: link.organisationCurrency,
    journals,
    oneCurrency,
    picksJournal,
    incomeFundId: facts.funds.incomeFundId,
    items,
    mappingOf: (subject, key) => mappings.get(mappingKey(subject, key)),
  };
  const entries = entriesOf(
    facts,
    link.settings,
    records.filter((record) => record.id !== but),
    new Map(kinds.map((kind) => [kind.key, kind.label])),
  )
    // A journal stands by itself: it pays no bill and settles no invoice.
    .map((entry) => (journals ? { ...entry, settles: null } : entry));
  return {
    link,
    items,
    mappings,
    records,
    ready: entries.map((entry) => ({ entry, coded: codeEntry(entry, setup) })),
    funds: facts.funds.funds,
    files: new Map(files.map(({ id, number }) => [id, number])),
    ...differencesIn(facts, records, journals, (fundId) => incomeGoesTo(fundId, setup)),
  };
}

export function toReady(
  { entry, coded }: ReadyEntry,
  names: ReadonlyMap<string, string>,
  items: readonly PackageItem[],
): ReadyRecord {
  return {
    kind: entry.kind,
    sourceId: entry.sourceId,
    turn: entry.turn,
    dated: entry.dated,
    dueOn: entry.dueOn,
    amountMinor: entry.amountMinor,
    currency: currencyOf(entry.currency),
    down: entry.down,
    partyName: entry.payerName ?? names.get(entry.partyId ?? '') ?? null,
    detail: entry.detail,
    path: entry.path,
    holds: [...coded.holds],
    uncoded: coded.uncoded,
    lines: readableLines(coded.lines, items),
  };
}

export function toRecord(
  record: KeptRecord,
  names: ReadonlyMap<string, string>,
  state: Pick<AccountsState, 'files' | 'differenceOf'>,
): AccountsRecord {
  const file = record.fileId === null ? undefined : state.files.get(record.fileId);
  return {
    id: record.id,
    kind: record.kind,
    sourceId: record.sourceId,
    turn: record.turn,
    dated: record.dated,
    dueOn: record.dueOn,
    amountMinor: record.amountMinor,
    currency: currencyOf(record.currency),
    down: record.down,
    partyName: record.payerName ?? names.get(record.partyId ?? '') ?? null,
    detail: record.detail,
    path: record.path,
    number: record.number,
    status: record.status,
    reason: record.reason,
    problem: record.problem,
    problemDetail: record.problemDetail,
    ledgerStatus: record.ledgerStatus,
    ledgerPaidOn: record.ledgerPaidOn,
    difference: state.differenceOf(record),
    sentAt: isoOrNull(record.sentAt),
    checkedAt: isoOrNull(record.checkedAt),
    file: record.fileId === null || file === undefined ? null : { id: record.fileId, number: file },
    putRightAt: isoOrNull(record.putRightAt),
    createdAt: iso(record.createdAt),
  };
}

export { mappingKey };
