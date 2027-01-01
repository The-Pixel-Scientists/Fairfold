// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The bank details routes' handlers (ADR 0043). The server seals each value
// before it reaches the database, and opens one only for the reveal route
// and the payment file. Every rule that keeps a payee's money safe is the
// database's own (migration 0143): the handlers ask first so they can answer
// in plain words, and the triggers decide.
//
// A request that approves does three things in one transaction: records how
// the member checked the details with the payee, records their decision
// through the platform's approval service, and, where that settles the
// request, marks the version approved, which starts its cooling-off period.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import {
  BANK_DETAILS_STEP,
  BANK_DETAILS_WORKFLOW,
  digitsOf,
  financeRefusals,
  ibanCountry,
  normaliseAccount,
  normaliseBankCode,
  normaliseBic,
  isIban,
  normaliseIban,
  type BankAccountKind,
  type BankDetailsInput,
  type BankDetailsList,
  type BankDetailsReveal,
  type BankDetailsStatus,
  type BankDetailsVersion,
  type CloseReason,
  type CopResult,
  type FinanceRefusal,
  type Payee,
  type PayeeList,
  type PayeeState,
  type VerificationMethod,
} from '../contracts/index.ts';
import { baseOf } from './requests.ts';
import { approvalSummaries } from './approvals.ts';
import {
  constraintOf,
  financeDb,
  iso,
  tenantOf,
  type Args,
  type BankDetailsVault,
  type FinanceContext,
  type FinanceDependencies,
  type SealedColumn,
  type SealedPlace,
  type Tx,
} from './context.ts';

export interface VersionParams {
  readonly params: { readonly versionId: string };
}

const COLUMNS = [
  'id',
  'payee_party_id',
  'kind',
  'country',
  'bic',
  'account_last4',
  'fingerprint',
  'account_fingerprint',
  'key_version',
  'status',
  'cop_result',
  'proposed_by',
  'proposed_at',
  'approved_at',
  'active_from',
  'close_reason',
] as const;

interface VersionRow {
  readonly id: string;
  readonly payee_party_id: string;
  readonly kind: string;
  readonly country: string;
  readonly bic: string | null;
  readonly account_last4: string | null;
  readonly fingerprint: Buffer | null;
  readonly account_fingerprint: Buffer | null;
  readonly key_version: number | null;
  readonly status: string;
  readonly cop_result: string;
  readonly proposed_by: string;
  readonly proposed_at: Date;
  readonly approved_at: Date | null;
  readonly active_from: Date | null;
  readonly close_reason: string | null;
}

/** The database's refusals, by constraint, as the refusal each reads as. */
const REFUSALS: Readonly<Record<string, FinanceRefusal>> = {
  bank_account_version_one_proposed: 'changeWaiting',
  bank_account_verification_open: 'notWaiting',
  bank_account_version_transition: 'notWaiting',
  bank_account_version_approval_needed: 'notWaiting',
};

/** What the erasure guard raises when a row would name an erased party (migration 0033). */
const ERASED = '55000';

export function bankDetailsHandlers(deps: FinanceDependencies) {
  const refuse = (code: FinanceRefusal): Error => deps.refuse(409, financeRefusals[code]);

  /** Runs a statement the database may refuse, and answers its refusal in plain words. */
  async function checked<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if ((error as { code?: unknown }).code === ERASED) throw refuse('payeeErased');
      const code = REFUSALS[constraintOf(error) ?? ''];
      throw code === undefined ? error : refuse(code);
    }
  }

  /** Each payee's version in use now, by payee. */
  async function activeVersions(tx: Tx, payees: readonly string[]): Promise<Map<string, string>> {
    const active = new Map<string, string>();
    if (payees.length === 0) return active;
    const rows = await financeDb(tx)
      .selectFrom('finance.bank_account_version as v')
      .select(['v.payee_party_id'])
      .select((eb) =>
        eb.fn<string | null>('finance.active_bank_account_version', ['v.payee_party_id']).as('id'),
      )
      .where('v.payee_party_id', 'in', [...new Set(payees)])
      .groupBy('v.payee_party_id')
      .execute();
    for (const row of rows) if (row.id !== null) active.set(row.payee_party_id, row.id);
    return active;
  }

  function statusOf(row: VersionRow, active: string | undefined, now: Date): BankDetailsStatus {
    if (row.status !== 'approved') return row.status as BankDetailsStatus;
    if (row.active_from !== null && row.active_from > now) return 'cooling_off';
    return row.id === active ? 'active' : 'replaced';
  }

  /** The versions as the routes answer them, in the order given. */
  async function views(
    tx: Tx,
    member: FinanceContext['membership'],
    rows: readonly VersionRow[],
  ): Promise<BankDetailsVersion[]> {
    if (rows.length === 0) return [];
    const db = financeDb(tx);
    const ids = rows.map(({ id }) => id);
    const [links, verifications, active] = await Promise.all([
      db
        .selectFrom('finance.bank_account_version_approval')
        .select(['version_id', 'approval_request_id'])
        .where('version_id', 'in', ids)
        .execute(),
      db
        .selectFrom('finance.bank_account_verification')
        .select(['version_id', 'verified_by'])
        .where('version_id', 'in', ids)
        .orderBy('verified_at')
        .execute(),
      activeVersions(
        tx,
        rows.map((row) => row.payee_party_id),
      ),
    ]);
    const approvals = await approvalSummaries(
      tx,
      member,
      BANK_DETAILS_STEP,
      links.map((link) => link.approval_request_id),
    );
    const elsewhere = await usedElsewhere(tx, rows);
    // A role says whether its holder sees the name, as well as whether they approve (ADR 0043).
    const accountNames = member.permissions.has('finance.account_names.read')
      ? await namesToCheck(tx, deps.vault, rows)
      : new Map<string, string>();
    const now = new Date();
    return rows.map((row) => {
      const link = links.find((found) => found.version_id === row.id);
      const approval = (link && approvals.get(link.approval_request_id)) ?? null;
      return {
        id: row.id,
        payeePartyId: row.payee_party_id,
        kind: row.kind as BankAccountKind,
        country: row.country,
        bic: row.bic,
        accountLast4: row.account_last4,
        status: statusOf(row, active.get(row.payee_party_id), now),
        copResult: row.cop_result as CopResult,
        proposedBy: row.proposed_by,
        proposedAt: iso(row.proposed_at),
        approvedAt: row.approved_at === null ? null : iso(row.approved_at),
        activeFrom: row.active_from === null ? null : iso(row.active_from),
        closeReason: row.close_reason as CloseReason | null,
        verifiedBy: verifications
          .filter((found) => found.version_id === row.id)
          .map((found) => found.verified_by),
        sameDetailsElsewhere: elsewhere.has(row.id),
        approval,
        accountName: approval?.canDecide === true ? (accountNames.get(row.id) ?? null) : null,
      };
    });
  }

  const readRow = (tx: Tx, versionId: string, lock = false) => {
    const query = financeDb(tx)
      .selectFrom('finance.bank_account_version')
      .select(COLUMNS)
      .where('id', '=', versionId);
    return (lock ? query.forUpdate() : query).executeTakeFirst();
  };

  async function view(tx: Tx, context: FinanceContext, versionId: string) {
    const row = await readRow(tx, versionId);
    if (row === undefined) throw deps.notFound();
    const [found] = await views(tx, context.membership, [row]);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  const requestOf = async (tx: Tx, versionId: string): Promise<string | undefined> =>
    (
      await financeDb(tx)
        .selectFrom('finance.bank_account_version_approval')
        .select('approval_request_id')
        .where('version_id', '=', versionId)
        .executeTakeFirst()
    )?.approval_request_id;

  /**
   * Closes a version that will not be used, and deletes its sealed details
   * in the same step unless fraud is suspected, when they are kept for
   * whoever looks into it, or a payment run holds them, as the record of what
   * it paid.
   */
  async function close(
    tx: Tx,
    versionId: string,
    status: 'rejected' | 'withdrawn',
    reason: CloseReason,
  ): Promise<void> {
    const db = financeDb(tx);
    await checked(() =>
      db
        .updateTable('finance.bank_account_version')
        .set({ status, close_reason: reason })
        .where('id', '=', versionId)
        .execute(),
    );
    if (reason !== 'suspected_fraud') {
      await db
        .updateTable('finance.bank_account_version')
        .set({ account_number: null })
        .where('id', '=', versionId)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('finance.payment_run_item as i')
                .select('i.id')
                .where('i.bank_account_version_id', '=', versionId),
            ),
          ),
        )
        .execute();
    }
  }

  async function listPayees({ tx }: Args<object>): Promise<PayeeList> {
    const db = financeDb(tx);
    const [versions, waiting] = await Promise.all([
      db
        .selectFrom('finance.bank_account_version')
        .select(['id', 'payee_party_id', 'account_last4', 'status', 'active_from'])
        .where('status', 'in', ['proposed', 'approved'])
        .execute(),
      db
        .selectFrom('finance.payment_request')
        .select(['payee_party_id'])
        .select((eb) => [
          eb.fn.countAll<string>().as('count'),
          // In the base currency, so requests in several currencies add up (#144).
          eb.fn.sum<string>('base_amount_minor').as('total'),
        ])
        .where('status', '=', 'requested')
        .groupBy('payee_party_id')
        .execute(),
    ]);
    const ids = [...new Set([...versions, ...waiting].map(({ payee_party_id }) => payee_party_id))];
    const [names, active] = await Promise.all([deps.payeeNames(tx, ids), activeVersions(tx, ids)]);
    const now = new Date();
    const payees = ids.flatMap((partyId): Payee[] => {
      const name = names.get(partyId);
      // A payee whose record is gone is not listed; its rows stay as the record of what was paid.
      if (name === undefined) return [];
      const own = versions.filter((version) => version.payee_party_id === partyId);
      const inUse = own.find((version) => version.id === active.get(partyId));
      const cooling = own.some(
        (v) => v.status === 'approved' && v.active_from !== null && v.active_from > now,
      );
      const proposed = own.some((version) => version.status === 'proposed');
      const state: PayeeState = inUse
        ? 'active'
        : cooling
          ? 'cooling_off'
          : proposed
            ? 'proposed'
            : 'none';
      const due = waiting.find((found) => found.payee_party_id === partyId);
      return [
        {
          partyId,
          name,
          bankDetails: state,
          changePending: inUse !== undefined && (cooling || proposed),
          accountLast4: inUse?.account_last4 ?? null,
          waitingCount: Number(due?.count ?? 0),
          waitingMinor: Number(due?.total ?? 0),
        },
      ];
    });
    payees.sort(
      (a, b) => a.name.localeCompare(b.name, LANGUAGE) || (a.partyId < b.partyId ? -1 : 1),
    );
    return { currency: (await baseOf(tx)).base, payees };
  }

  async function listBankDetails({
    tx,
    context,
    input,
  }: Args<{ params: { partyId: string } }>): Promise<BankDetailsList> {
    const { partyId } = input.params;
    const name = (await deps.payeeNames(tx, [partyId])).get(partyId);
    if (name === undefined) throw deps.notFound();
    const rows = await financeDb(tx)
      .selectFrom('finance.bank_account_version')
      .select(COLUMNS)
      .where('payee_party_id', '=', partyId)
      .orderBy('proposed_at', 'desc')
      .orderBy('id', 'desc')
      .execute();
    return {
      payeePartyId: partyId,
      payeeName: name,
      versions: await views(tx, context.membership, rows),
    };
  }

  async function getBankDetails({
    tx,
    context,
    input,
  }: Args<VersionParams>): Promise<BankDetailsVersion> {
    return view(tx, context, input.params.versionId);
  }

  async function proposeBankDetails({
    tx,
    context,
    input,
  }: Args<{ params: { partyId: string }; body: BankDetailsInput }>): Promise<BankDetailsVersion> {
    const { vault } = deps;
    if (vault === undefined) throw refuse('notSetUp');
    const { partyId } = input.params;
    if (!(await deps.payeeNames(tx, [partyId])).has(partyId)) throw deps.notFound();

    const db = financeDb(tx);
    const tenantId = await tenantOf(tx);
    const id = deps.newId();
    const sealed = (column: SealedColumn, value: string) =>
      vault.seal({ column, versionId: id, tenantId }, value);
    const account = accountOf(input.body);
    await checked(() =>
      db
        .insertInto('finance.bank_account_version')
        .values({
          tenant_id: tenantId,
          id,
          payee_party_id: partyId,
          kind: account.kind,
          country: account.country,
          bic: account.bic === '' ? null : account.bic,
          account_name: sealed('account_name', input.body.accountName),
          sort_code: account.sortCode === '' ? null : sealed('sort_code', account.sortCode),
          account_number: sealed('account_number', account.accountNumber),
          roll_number: account.rollNumber === '' ? null : sealed('roll_number', account.rollNumber),
          bank_code: account.bankCode === '' ? null : sealed('bank_code', account.bankCode),
          key_version: vault.current,
          account_last4: account.accountNumber.slice(-4),
          fingerprint: vault.fingerprint(tenantId, account.fingerprint),
          account_fingerprint: vault.fingerprint(tenantId, account.account),
          proposed_by: context.membership.id,
        })
        .execute(),
    );
    const requestId = await context.workflow.request({
      definitionKey: BANK_DETAILS_WORKFLOW,
      stepId: BANK_DETAILS_STEP,
      subjectPartyId: partyId,
      // A change of payment details moves no money itself, so any rule for it covers it.
      governed: { action: 'payment_details', amountMinor: 0 },
    });
    await db
      .insertInto('finance.bank_account_version_approval')
      .values({ tenant_id: tenantId, version_id: id, approval_request_id: requestId })
      .execute();
    await context.audit.record({
      action: 'finance.bank_details.proposed',
      entityId: id,
      subjectPartyId: partyId,
      changes: {
        'finance.bank_account_version.status': { after: 'proposed' },
        'finance.bank_account_version.key_version': { after: vault.current },
      },
    });
    return view(tx, context, id);
  }

  async function approveBankDetails({
    tx,
    context,
    input,
  }: Args<VersionParams & { body: { method: VerificationMethod } }>) {
    const { versionId } = input.params;
    const db = financeDb(tx);
    const row = await readRow(tx, versionId, true);
    if (row === undefined) throw deps.notFound();
    const requestId = await requestOf(tx, versionId);
    if (row.status !== 'proposed' || requestId === undefined) throw refuse('notWaiting');
    if (row.proposed_by === context.membership.id) throw refuse('ownChange');

    const tenantId = await tenantOf(tx);
    await checked(() =>
      db
        .insertInto('finance.bank_account_verification')
        .values({
          tenant_id: tenantId,
          version_id: versionId,
          verified_by: context.membership.id,
          method: input.body.method,
        })
        .onConflict((conflict) => conflict.constraint('bank_account_verification_once').doNothing())
        .execute(),
    );
    await context.audit.record({
      action: 'finance.bank_details.verified',
      entityId: versionId,
      subjectPartyId: row.payee_party_id,
      changes: { 'finance.bank_account_verification.method': { after: input.body.method } },
    });
    const decided = await context.workflow.decide(requestId, { outcome: 'approve' });
    if (decided.status === 'approved') {
      const approved = await checked(() =>
        db
          .updateTable('finance.bank_account_version')
          .set({ status: 'approved' })
          .where('id', '=', versionId)
          .returning(['active_from'])
          .executeTakeFirstOrThrow(),
      );
      await context.audit.record({
        action: 'finance.bank_details.approved',
        entityId: versionId,
        subjectPartyId: row.payee_party_id,
        changes: {
          'finance.bank_account_version.status': { before: 'proposed', after: 'approved' },
          'finance.bank_account_version.active_from': {
            after: approved.active_from === null ? null : iso(approved.active_from),
          },
        },
      });
    }
    return view(tx, context, versionId);
  }

  async function rejectBankDetails({
    tx,
    context,
    input,
  }: Args<VersionParams & { body: { reason: CloseReason } }>) {
    const { versionId } = input.params;
    const row = await readRow(tx, versionId, true);
    if (row === undefined) throw deps.notFound();
    const requestId = await requestOf(tx, versionId);
    if (row.status !== 'proposed' || requestId === undefined) throw refuse('notWaiting');
    if (row.proposed_by === context.membership.id) throw refuse('ownChange');

    const { reason } = input.body;
    await context.workflow.decide(requestId, {
      outcome: 'reject',
      reasonCode: reason === 'entered_in_error' ? 'incorrect_details' : 'outside_policy',
    });
    await close(tx, versionId, 'rejected', reason);
    await context.audit.record({
      action: 'finance.bank_details.rejected',
      entityId: versionId,
      subjectPartyId: row.payee_party_id,
      changes: {
        'finance.bank_account_version.status': { before: 'proposed', after: 'rejected' },
        'finance.bank_account_version.close_reason': { after: reason },
      },
    });
    return view(tx, context, versionId);
  }

  async function withdrawBankDetails({
    tx,
    context,
    input,
  }: Args<VersionParams & { body: { reason: CloseReason } }>) {
    const { versionId } = input.params;
    const row = await readRow(tx, versionId, true);
    if (row === undefined) throw deps.notFound();
    const requestId = await requestOf(tx, versionId);
    if (row.status !== 'proposed' || requestId === undefined) throw refuse('notWaiting');
    if (row.proposed_by !== context.membership.id) throw refuse('notYours');

    const { reason } = input.body;
    await context.workflow.withdraw(
      requestId,
      reason === 'entered_in_error' ? 'made_in_error' : 'no_longer_needed',
    );
    await close(tx, versionId, 'withdrawn', reason);
    await context.audit.record({
      action: 'finance.bank_details.withdrawn',
      entityId: versionId,
      subjectPartyId: row.payee_party_id,
      changes: {
        'finance.bank_account_version.status': { before: 'proposed', after: 'withdrawn' },
        'finance.bank_account_version.close_reason': { after: reason },
      },
    });
    return view(tx, context, versionId);
  }

  async function stopBankDetails({
    tx,
    context,
    input,
  }: Args<VersionParams & { body: { reason: CloseReason } }>) {
    const { versionId } = input.params;
    const row = await readRow(tx, versionId, true);
    if (row === undefined) throw deps.notFound();
    const active = (await activeVersions(tx, [row.payee_party_id])).get(row.payee_party_id);
    const status = statusOf(row, active, new Date());
    if (status !== 'cooling_off' && status !== 'active') throw refuse('notStoppable');
    const { reason } = input.body;
    await close(tx, versionId, 'withdrawn', reason);
    await context.audit.record({
      action: 'finance.bank_details.stopped',
      entityId: versionId,
      subjectPartyId: row.payee_party_id,
      changes: {
        'finance.bank_account_version.status': { before: 'approved', after: 'withdrawn' },
        'finance.bank_account_version.close_reason': { after: reason },
      },
    });
    return view(tx, context, versionId);
  }

  async function revealBankDetails({
    tx,
    context,
    input,
  }: Args<VersionParams>): Promise<BankDetailsReveal> {
    const { vault } = deps;
    if (vault === undefined) throw refuse('notSetUp');
    const { versionId } = input.params;
    const row = await financeDb(tx)
      .selectFrom('finance.bank_account_version')
      .select([
        'payee_party_id',
        'kind',
        'country',
        'bic',
        'account_name',
        'sort_code',
        'account_number',
        'roll_number',
        'bank_code',
        'key_version',
      ])
      .where('id', '=', versionId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const details = openDetails(vault, {
      id: versionId,
      tenantId: await tenantOf(tx),
      ...row,
    });
    if (details === undefined) throw refuse('detailsDeleted');
    await context.audit.read({
      action: 'finance.bank_details.viewed',
      entityId: versionId,
      subjectPartyId: row.payee_party_id,
    });
    return { id: versionId, ...details };
  }

  return {
    listPayees,
    listBankDetails,
    getBankDetails,
    proposeBankDetails,
    approveBankDetails,
    rejectBankDetails,
    withdrawBankDetails,
    stopBankDetails,
    revealBankDetails,
  };
}

type Printed = Pick<
  VersionRow,
  'id' | 'payee_party_id' | 'key_version' | 'fingerprint' | 'account_fingerprint'
>;

/** Which of `rows` give an account that is, or was, on record for another payee. */
export async function usedElsewhere(
  tx: Tx,
  rows: readonly Printed[],
): Promise<ReadonlySet<string>> {
  const printsOf = (row: Pick<Printed, 'fingerprint' | 'account_fingerprint'>) =>
    [row.fingerprint, row.account_fingerprint].filter((print): print is Buffer => print !== null);
  const prints = rows.flatMap(printsOf);
  if (prints.length === 0) return new Set();
  const others = await financeDb(tx)
    .selectFrom('finance.bank_account_version')
    .select(['fingerprint', 'account_fingerprint', 'key_version', 'payee_party_id'])
    .where((eb) =>
      eb.or([eb('fingerprint', 'in', prints), eb('account_fingerprint', 'in', prints)]),
    )
    .execute();
  return new Set(
    rows
      .filter((row) =>
        others.some(
          (other) =>
            other.payee_party_id !== row.payee_party_id &&
            other.key_version === row.key_version &&
            printsOf(other).some((theirs) => printsOf(row).some((ours) => ours.equals(theirs))),
        ),
      )
      .map((row) => row.id),
  );
}

/**
 * The name on each account that waits for approval, for whoever approves it
 * to compare with the payee's (#1145). One that cannot be opened has none, so
 * that the page can still be read.
 */
async function namesToCheck(
  tx: Tx,
  vault: BankDetailsVault | undefined,
  rows: readonly VersionRow[],
): Promise<ReadonlyMap<string, string>> {
  const waiting = rows.filter((row) => row.status === 'proposed').map(({ id }) => id);
  if (vault === undefined || waiting.length === 0) return new Map();
  const tenantId = await tenantOf(tx);
  const sealed = await financeDb(tx)
    .selectFrom('finance.bank_account_version')
    .select(['id', 'account_name', 'key_version'])
    .where('id', 'in', waiting)
    .execute();
  return new Map(
    sealed.flatMap(({ id, account_name, key_version }) => {
      if (account_name === null || key_version === null) return [];
      try {
        const place = { column: 'account_name', versionId: id, tenantId } as const;
        return [[id, vault.open(place, account_name, key_version)] as const];
      } catch {
        return [];
      }
    }),
  );
}

/** What is stored for details as typed: each kind keeps its identifier in account_number. */
export interface StoredAccount {
  readonly kind: BankAccountKind;
  readonly country: string;
  /** Empty where there is none. */
  readonly bic: string;
  readonly sortCode: string;
  readonly accountNumber: string;
  readonly rollNumber: string;
  readonly bankCode: string;
  /**
   * What the reused-details check hashes. UK details hash as they always
   * have; an IBAN and an account abroad carry a word where the sort code
   * goes, which no sort code (all digits) can equal.
   */
  readonly fingerprint: {
    readonly sortCode: string;
    readonly accountNumber: string;
    readonly rollNumber: string;
  };
  /**
   * The account alone, however it was written: a UK IBAN is its sort code
   * and account number, and a roll number names whose money it is and not
   * another account.
   */
  readonly account: StoredAccount['fingerprint'];
}

/** An IBAN as the account it is, so that a UK one matches the same account given as a sort code and number. */
const ibanAccount = (iban: string): StoredAccount['fingerprint'] =>
  /^GB\d{2}[A-Z]{4}\d{14}$/.test(iban)
    ? { sortCode: iban.slice(8, 14), accountNumber: iban.slice(14), rollNumber: '' }
    : { sortCode: 'IBAN', accountNumber: iban, rollNumber: '' };

export function accountOf(body: BankDetailsInput): StoredAccount {
  switch (body.kind) {
    case 'uk': {
      const sortCode = digitsOf(body.sortCode);
      const accountNumber = digitsOf(body.accountNumber);
      const rollNumber = body.rollNumber ?? '';
      return {
        kind: 'uk',
        country: 'GB',
        bic: '',
        sortCode,
        accountNumber,
        rollNumber,
        bankCode: '',
        fingerprint: { sortCode, accountNumber, rollNumber },
        account: { sortCode, accountNumber, rollNumber: '' },
      };
    }
    case 'iban': {
      const iban = normaliseIban(body.iban);
      return {
        kind: 'iban',
        country: ibanCountry(iban),
        bic: normaliseBic(body.bic ?? ''),
        sortCode: '',
        accountNumber: iban,
        rollNumber: '',
        bankCode: '',
        fingerprint: { sortCode: 'IBAN', accountNumber: iban, rollNumber: '' },
        account: ibanAccount(iban),
      };
    }
    case 'international': {
      const bic = normaliseBic(body.bic);
      const accountNumber = normaliseAccount(body.accountNumber);
      const bankCode = normaliseBankCode(body.bankCode ?? '');
      // The bank, not its branch: the same account at one bank is the same account.
      const fingerprint = {
        sortCode: `BIC ${bic.slice(0, 6)} ${bankCode}`,
        accountNumber,
        rollNumber: '',
      };
      return {
        kind: 'international',
        country: body.country,
        bic,
        sortCode: '',
        accountNumber,
        rollNumber: '',
        bankCode,
        fingerprint,
        // An IBAN or UK details typed here are still the account they are.
        account: isIban(accountNumber)
          ? ibanAccount(accountNumber)
          : body.country === 'GB' && /^\d{6}$/.test(bankCode) && /^\d{8}$/.test(accountNumber)
            ? { sortCode: bankCode, accountNumber, rollNumber: '' }
            : fingerprint,
      };
    }
  }
}

/** A version's sealed columns, with what they are bound to. */
export interface SealedDetails {
  readonly id: string;
  readonly tenantId: string;
  readonly kind: string;
  readonly country: string;
  readonly bic: string | null;
  readonly account_name: Buffer | null;
  readonly sort_code: Buffer | null;
  readonly account_number: Buffer | null;
  readonly roll_number: Buffer | null;
  readonly bank_code: Buffer | null;
  readonly key_version: number | null;
}

/** The details in the clear, or undefined once they have been deleted. */
export function openDetails(
  vault: BankDetailsVault,
  row: SealedDetails,
): Omit<BankDetailsReveal, 'id'> | undefined {
  const { account_name, sort_code, account_number, roll_number, bank_code, key_version } = row;
  if (account_name === null || account_number === null || key_version === null) return undefined;
  const place = (column: SealedColumn): SealedPlace => ({
    column,
    versionId: row.id,
    tenantId: row.tenantId,
  });
  const opened = (column: SealedColumn, value: Buffer | null): string =>
    value === null ? '' : vault.open(place(column), value, key_version);
  const identifier = vault.open(place('account_number'), account_number, key_version);
  const kind = row.kind as BankAccountKind;
  return {
    kind,
    country: row.country,
    accountName: vault.open(place('account_name'), account_name, key_version),
    sortCode: opened('sort_code', sort_code),
    accountNumber: kind === 'iban' ? '' : identifier,
    rollNumber: opened('roll_number', roll_number),
    iban: kind === 'iban' ? identifier : '',
    bic: row.bic ?? '',
    bankCode: opened('bank_code', bank_code),
  };
}
