// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The payment run routes' handlers (ADR 0041, ADR 0052). A run gathers
// waiting payment requests whose payees can be paid now, is approved by
// members other than whoever made it, and is released as a payment file by a
// member with that duty. The database decides each step again (migration
// 0144): who made the run, that its approvers are apart from those who
// changed the bank details it pays, and that a request is paid only by a
// run that the bank has paid.
//
// The run's stored status has no "approved": a submitted run whose approval
// request is approved reads as approved here.

import { funderToday } from '@pixel-scientists/db';
import { currencyOf } from '@pixel-scientists/domain/platform';
import type { rejectionReasons } from '@pixel-scientists/domain/workflow';
import { peopleByUserIds } from '@pixel-scientists/party/server';

import {
  MAX_RUN_ITEMS,
  bankReferenceOf,
  PAYMENT_RUN_STEP,
  RUNS_PAGE_SIZE,
  PAYMENT_RUN_WORKFLOW,
  financeMessages,
  financeRefusals,
  releaseProblems,
  type ApprovalSummary,
  type FinanceRefusal,
  type PaymentFile,
  type PaymentRun,
  type PaymentRunCreated,
  type PaymentRunInput,
  type PaymentRunItem,
  type PaymentRunGroup,
  type PaymentRunList,
  type PaymentRunQuery,
  type PaymentRunStatus,
  type PaymentRunSummary,
  type ReleaseProblem,
} from '../contracts/index.ts';
import { approvalSummaries } from './approvals.ts';
import { openDetails, usedElsewhere } from './bank-details.ts';
import {
  constraintOf,
  fieldProblem,
  financeDb,
  iso,
  tenantOf,
  type Args,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
  withdrawnSources,
} from './context.ts';
import { heldUpBy } from './independence.ts';
import { noReturns, returnFacts } from './returns.ts';
import { paymentFile, type PaymentLine } from './payment-file.ts';

/** The stored statuses each of the list's filters takes in. */
const groupStatuses: Record<PaymentRunGroup, readonly string[]> = {
  open: ['draft', 'submitted', 'released'],
  paid: ['paid'],
  cancelled: ['cancelled'],
};

/** What each run holds, and what a cancelled one held (migration 0630). */
const ITEM_TABLES = ['finance.payment_run_item', 'finance.payment_run_cancelled_item'] as const;

/** Which of the two to read. Every column read here is in both, so the types follow the first. */
const itemTable = (cancelled: boolean) =>
  (cancelled
    ? 'finance.payment_run_cancelled_item as i'
    : 'finance.payment_run_item as i') as 'finance.payment_run_item as i';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A page's last run, by id: the next page starts after it. */
const encodeRunCursor = (id: string): string => Buffer.from(id).toString('base64url');

function decodeRunCursor(cursor: string): string | null {
  const id = Buffer.from(cursor, 'base64url').toString();
  return ID.test(id) ? id : null;
}

type RejectionReason = (typeof rejectionReasons)[number];

export interface RunParams {
  readonly params: { readonly runId: string };
}

interface RunRow {
  readonly id: string;
  readonly status: string;
  readonly created_by: string;
  readonly created_at: Date;
  readonly released_at: Date | null;
  readonly released_by: string | null;
  readonly paid_by: string | null;
  readonly release_count: number;
  readonly paid_on: string | null;
  readonly file_sha256: Buffer | null;
  readonly currency: string;
}

/** The database's refusals, by constraint, as the refusal each reads as. */
const REFUSALS: Readonly<Record<string, FinanceRefusal>> = {
  payment_run_submit: 'runNotYours',
  payment_run_approval_requester: 'runNotYours',
  payment_run_transition: 'runClosed',
  payment_run_final: 'runClosed',
  payment_run_approval_needed: 'runApprovalNeeded',
  payment_run_empty: 'nothingToPay',
  payment_run_bank_details_changed: 'runBankDetailsChanged',
  payment_run_approver_entered_details: 'runApproverEnteredDetails',
  payment_run_approvers_not_independent: 'runApproversNotIndependent',
  payment_run_paid_on: 'paidOnRange',
  payment_run_item_draft: 'runNotDraft',
};

/** A payee's name as the run holds it, or as it is now for a run made before names were kept. */
const namesOf = (
  held: string | null,
  now: string,
): Pick<PaymentRunItem, 'payeeName' | 'payeeNameNow'> => ({
  payeeName: held ?? now,
  payeeNameNow: held === null || now === '' || held === now ? null : now,
});

/** The name a run keeps, or none for a payee with no name on record. */
const heldName = (name: string | undefined): string | null =>
  name === undefined || name === '' ? null : name;

const problemOf = (code: string | null): ReleaseProblem | null => {
  const found = code?.replace(/^payment_run_/, '');
  return (releaseProblems as readonly string[]).includes(found ?? '')
    ? (found as ReleaseProblem)
    : null;
};

export function runHandlers(deps: FinanceDependencies) {
  const refuse = (code: FinanceRefusal): Error => deps.refuse(409, financeRefusals[code]);

  /** Runs a statement the database may refuse, and answers its refusal in plain words. */
  async function checked<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const code = REFUSALS[constraintOf(error) ?? ''];
      throw code === undefined ? error : refuse(code);
    }
  }

  const selectRuns = (tx: Tx) =>
    financeDb(tx)
      .selectFrom('finance.payment_run')
      .select((eb) => [
        'id',
        'status',
        'created_by',
        'created_at',
        'released_at',
        'released_by',
        'paid_by',
        'release_count',
        eb.cast<string | null>('paid_on', 'text').as('paid_on'),
        'file_sha256',
        'currency',
      ]);

  const requestsOf = async (tx: Tx, runIds: readonly string[]): Promise<Map<string, string>> =>
    runIds.length === 0
      ? new Map()
      : new Map(
          (
            await financeDb(tx)
              .selectFrom('finance.payment_run_approval')
              .select(['payment_run_id', 'approval_request_id'])
              .where('payment_run_id', 'in', [...runIds])
              .execute()
          ).map((row) => [row.payment_run_id, row.approval_request_id]),
        );

  function statusOf(row: RunRow, approval: ApprovalSummary | undefined): PaymentRunStatus {
    if (row.status === 'submitted' && approval?.status === 'approved') return 'approved';
    return row.status as PaymentRunStatus;
  }

  /** The runs as a list answers them, in the order given, with each run's approval. */
  async function summaries(
    tx: Tx,
    member: FinanceContext['membership'],
    rows: readonly RunRow[],
  ): Promise<{ summary: PaymentRunSummary; approval: ApprovalSummary | null }[]> {
    if (rows.length === 0) return [];
    const ids = rows.map(({ id }) => id);
    // A cancelled run's payments are free for another run, and what it held is kept apart (#1130).
    const totals = (
      await Promise.all(
        ITEM_TABLES.map((table) =>
          financeDb(tx)
            .selectFrom(table)
            .select(['run_id'])
            .select((eb) => [
              eb.fn.countAll<string>().as('count'),
              eb.fn.sum<string>('amount_minor').as('total'),
            ])
            .where('run_id', 'in', ids)
            .groupBy('run_id')
            .execute(),
        ),
      )
    ).flat();
    const requests = await requestsOf(tx, ids);
    const approvals = await approvalSummaries(tx, member, PAYMENT_RUN_STEP, [...requests.values()]);
    return rows.map((row) => {
      const total = totals.find((found) => found.run_id === row.id);
      const approval = approvals.get(requests.get(row.id) ?? '');
      return {
        approval: approval ?? null,
        summary: {
          id: row.id,
          status: statusOf(row, approval),
          createdBy: row.created_by,
          createdAt: iso(row.created_at),
          itemCount: Number(total?.count ?? 0),
          totalMinor: Number(total?.total ?? 0),
          currency: currencyOf(row.currency),
          releasedAt: row.released_at === null ? null : iso(row.released_at),
          releaseCount: row.release_count,
          paidOn: row.paid_on,
        },
      };
    });
  }

  /**
   * The saved payment file each payment was in before this run was made, by
   * request: that of a run cancelled since, which the bank may have been
   * given all the same (#1130). Payments are matched by what they are for, so
   * one taken back and asked for again is still found.
   */
  async function earlierFiles(
    tx: Tx,
    run: RunRow,
  ): Promise<Map<string, NonNullable<PaymentRunItem['earlierFile']>>> {
    const rows = await financeDb(tx)
      .selectFrom('finance.payment_run_cancelled_item as held')
      .innerJoin('finance.payment_run as r', 'r.id', 'held.run_id')
      .innerJoin('finance.payment_request as was', 'was.id', 'held.request_id')
      .innerJoin('finance.payment_request as now', (join) =>
        join
          .onRef('now.source_module', '=', 'was.source_module')
          .onRef('now.source_kind', '=', 'was.source_kind')
          .onRef('now.source_id', '=', 'was.source_id'),
      )
      .innerJoin(itemTable(run.status === 'cancelled'), 'i.request_id', 'now.id')
      .select(['now.id', 'r.id as run_id', 'r.released_at'])
      .where('i.run_id', '=', run.id)
      .where('r.id', '<>', run.id)
      .where('r.released_at', 'is not', null)
      .where('r.created_at', '<=', run.created_at)
      .orderBy('r.released_at')
      .execute();
    return new Map(
      rows.flatMap((row) =>
        row.released_at === null
          ? []
          : [[row.id, { runId: row.run_id, savedAt: iso(row.released_at) }] as const],
      ),
    );
  }

  async function itemsOf(
    tx: Tx,
    run: RunRow,
    member: FinanceContext['membership'],
  ): Promise<PaymentRunItem[]> {
    const cancelled = run.status === 'cancelled';
    const rows = await financeDb(tx)
      .selectFrom(itemTable(cancelled))
      .innerJoin('finance.payment_request as r', 'r.id', 'i.request_id')
      .innerJoin('finance.bank_account_version as v', 'v.id', 'i.bank_account_version_id')
      .select((eb) => [
        'i.request_id',
        'i.payee_party_id',
        'i.payee_name',
        'i.amount_minor',
        'i.new_account',
        'i.bank_account_version_id',
        'v.account_last4',
        'v.id as version_id',
        'v.key_version',
        'v.fingerprint',
        'v.account_fingerprint',
        eb.cast<string>('r.due_on', 'text').as('due_on'),
        'r.source_module',
        'r.source_kind',
        'r.source_id',
        'r.status',
        'r.requested_at',
        'r.again_of',
        eb.cast<string | null>('r.returned_on', 'text').as('returned_on'),
        'r.returned_reason',
        'r.returned_note',
      ])
      .where('i.run_id', '=', run.id)
      .orderBy('r.due_on')
      .orderBy('i.request_id')
      .execute();
    // New details that wait for approval do not hold a run, so it says that they are there (#1136).
    const changing =
      rows.length === 0 || cancelled || run.status === 'paid'
        ? []
        : await financeDb(tx)
            .selectFrom('finance.bank_account_version')
            .select('payee_party_id')
            .where('status', '=', 'proposed')
            .where(
              'payee_party_id',
              'in',
              rows.map((row) => row.payee_party_id),
            )
            .execute();
    const settled = cancelled || run.status === 'paid';
    const [names, withdrawn, returns, files, elsewhere, sanctions] = await Promise.all([
      deps.payeeNames(
        tx,
        rows.map((row) => row.payee_party_id),
      ),
      withdrawnSources(tx, deps, rows),
      // A payment that left a cancelled run may have come back since, from another one.
      cancelled
        ? noReturns
        : returnFacts(
            tx,
            rows.map((row) => ({ ...row, id: row.request_id })),
          ),
      earlierFiles(tx, run),
      usedElsewhere(
        tx,
        rows.map((row) => ({ ...row, id: row.version_id })),
      ),
      // Told to whoever may approve the run, since paying somebody on the list can be an offence.
      settled || !member.permissions.has('finance.payment_runs.approve')
        ? new Map<string, 'confirmed' | 'possible'>()
        : deps.sanctionsMatches(
            tx,
            rows.map((row) => row.payee_party_id),
          ),
    ]);
    return rows.map((row) => ({
      requestId: row.request_id,
      payeePartyId: row.payee_party_id,
      // The name the run's approvers saw, and the one the payee has now where that differs (#1142).
      ...namesOf(row.payee_name, names.get(row.payee_party_id) ?? ''),
      accountLast4: row.account_last4,
      amountMinor: Number(row.amount_minor),
      dueOn: row.due_on,
      reference: bankReferenceOf(row.request_id),
      newAccount: row.new_account,
      sameDetailsElsewhere: elsewhere.has(row.version_id),
      changeWaiting: changing.some((version) => version.payee_party_id === row.payee_party_id),
      sanctions: sanctions.get(row.payee_party_id) ?? null,
      source: { module: row.source_module, kind: row.source_kind, id: row.source_id },
      cameBack: returns.cameBack.get(row.request_id) ?? null,
      paysAgain: returns.paysAgain.get(row.request_id) ?? null,
      earlierFile: files.get(row.request_id) ?? null,
      offerWithdrawn: withdrawn.has(row.source_id),
    }));
  }

  async function view(tx: Tx, context: FinanceContext, runId: string): Promise<PaymentRun> {
    const row = await selectRuns(tx).where('id', '=', runId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const [found] = await summaries(tx, context.membership, [row]);
    if (found === undefined) throw deps.notFound();
    const problem =
      row.status === 'submitted'
        ? (
            await financeDb(tx)
              .selectNoFrom((eb) =>
                eb
                  .fn<string | null>('finance.payment_run_release_problem', [eb.val(runId)])
                  .as('problem'),
              )
              .executeTakeFirstOrThrow()
          ).problem
        : null;
    const items = await itemsOf(tx, row, context.membership);
    return {
      ...found.summary,
      items,
      heldUpBy: await heldUpBy(deps, tx, { ...found.summary, items, approval: found.approval }),
      approval: found.approval,
      releaseProblem: problemOf(problem),
      fileSha256: row.file_sha256?.toString('hex') ?? null,
      people: await peopleOf(tx, row, found.approval),
    };
  }

  /** Who made, approved, released and recorded paid a run, by name. */
  async function peopleOf(
    tx: Tx,
    row: RunRow,
    approval: ApprovalSummary | null,
  ): Promise<PaymentRun['people']> {
    const db = financeDb(tx);
    const approvers =
      approval === null
        ? []
        : (
            await db
              .selectFrom('app.approval_decision')
              .select('decided_by')
              .where('request_id', '=', approval.requestId)
              .where('outcome', '=', 'approve')
              .where('decided_by', '<>', row.created_by)
              .execute()
          ).map(({ decided_by }) => decided_by);
    const ids = [
      ...new Set([row.created_by, ...approvers, row.released_by ?? [], row.paid_by ?? []].flat()),
    ];
    const members = await db
      .selectFrom('app.membership')
      .select(['id', 'user_id'])
      .where('id', 'in', ids)
      .execute();
    const people = await peopleByUserIds(
      tx,
      members.map(({ user_id }) => user_id),
    );
    const users = new Map(members.map(({ id, user_id }) => [id, user_id]));
    const nameOf = (membershipId: string | null): string | null => {
      if (membershipId === null) return null;
      const person = people.get(users.get(membershipId) ?? '');
      const name = [person?.givenName, person?.familyName].filter(Boolean).join(' ');
      return name === '' ? null : name;
    };
    return {
      madeBy: nameOf(row.created_by),
      approvedBy: [...new Set(approvers)].flatMap((id) => nameOf(id) ?? []),
      releasedBy: nameOf(row.released_by),
      paidBy: nameOf(row.paid_by),
    };
  }

  const lockRun = async (tx: Tx, runId: string): Promise<RunRow> => {
    const row = await selectRuns(tx).where('id', '=', runId).forUpdate().executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  };

  /**
   * Cancels a run that is not yet paid, and frees its payments for another
   * run. The database keeps what it held (migration 0630).
   */
  async function cancel(tx: Tx, context: FinanceContext, row: RunRow): Promise<void> {
    const db = financeDb(tx);
    await checked(() =>
      db
        .updateTable('finance.payment_run')
        .set({ status: 'cancelled' })
        .where('id', '=', row.id)
        .execute(),
    );
    await checked(() =>
      db.deleteFrom('finance.payment_run_item').where('run_id', '=', row.id).execute(),
    );
    await context.audit.record({
      action: 'finance.payment_run.cancelled',
      entityId: row.id,
      changes: { 'finance.payment_run.status': { before: row.status, after: 'cancelled' } },
    });
  }

  async function listPaymentRuns({
    tx,
    context,
    input,
  }: Args<{ query: PaymentRunQuery }>): Promise<PaymentRunList> {
    const { status, paidFrom, cursor } = input.query;
    const db = financeDb(tx);
    const after = cursor === undefined ? undefined : decodeRunCursor(cursor);
    if (after === null) throw deps.refuse(400, financeRefusals.page);
    const start =
      after === undefined
        ? undefined
        : await db
            .selectFrom('finance.payment_run')
            .select(['created_at', 'id'])
            .where('id', '=', after)
            .executeTakeFirst();
    if (start === undefined && after !== undefined) {
      throw deps.refuse(400, financeRefusals.page);
    }

    let page = selectRuns(tx);
    let counted = db
      .selectFrom('finance.payment_run as r')
      .leftJoin(itemTable(status === 'cancelled'), 'i.run_id', 'r.id')
      .leftJoin('finance.payment_request as q', 'q.id', 'i.request_id')
      .select((eb) => [
        'r.currency',
        eb.fn.count<string>('r.id').distinct().as('runs'),
        eb.fn.coalesce(eb.fn.sum<string>('i.amount_minor'), eb.lit(0)).as('total'),
        eb.fn
          .coalesce(
            eb.fn.sum<string>('i.amount_minor').filterWhere('q.status', '=', 'returned'),
            eb.lit(0),
          )
          .as('returned'),
      ])
      .groupBy('r.currency');
    if (status !== undefined) {
      page = page.where('status', 'in', [...groupStatuses[status]]);
      counted = counted.where('r.status', 'in', [...groupStatuses[status]]);
    }
    if (paidFrom !== undefined) {
      page = page.where((eb) => eb(eb.cast<string>('paid_on', 'text'), '>=', paidFrom));
      counted = counted.where((eb) => eb(eb.cast<string>('r.paid_on', 'text'), '>=', paidFrom));
    }
    if (start !== undefined) {
      page = page.where((eb) =>
        eb.or([
          eb('created_at', '<', start.created_at),
          eb.and([eb('created_at', '=', start.created_at), eb('id', '<', start.id)]),
        ]),
      );
    }
    const rows = await page
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(RUNS_PAGE_SIZE + 1)
      .execute();
    const shown = rows.slice(0, RUNS_PAGE_SIZE);
    const last = shown.at(-1);
    const totals = await counted.orderBy('r.currency').execute();
    return {
      runs: (await summaries(tx, context.membership, shown)).map(({ summary }) => summary),
      totals: {
        runs: totals.reduce((sum, row) => sum + Number(row.runs), 0),
        amounts: totals.map((row) => ({
          currency: currencyOf(row.currency),
          totalMinor: Number(row.total),
          returnedMinor: Number(row.returned),
        })),
      },
      nextCursor:
        rows.length > RUNS_PAGE_SIZE && last !== undefined ? encodeRunCursor(last.id) : null,
    };
  }

  async function getPaymentRun({ tx, context, input }: Args<RunParams>): Promise<PaymentRun> {
    return view(tx, context, input.params.runId);
  }

  async function createPaymentRun({
    tx,
    context,
    input,
  }: Args<{ body: PaymentRunInput }>): Promise<PaymentRunCreated> {
    const db = financeDb(tx);
    const { dueBy, requestIds } = input.body;
    let waiting = db
      .selectFrom('finance.payment_request as r')
      .leftJoin('finance.payment_run_item as i', 'i.request_id', 'r.id')
      .where('r.status', '=', 'requested')
      .where('i.run_id', 'is', null);
    if (requestIds !== undefined) waiting = waiting.where('r.id', 'in', requestIds);
    if (dueBy !== undefined) {
      waiting = waiting.where((eb) => eb(eb.cast<string>('r.due_on', 'text'), '<=', dueBy));
    }
    const payable = waiting.where((eb) =>
      eb.fn<boolean>('finance.payee_payable', ['r.payee_party_id']),
    );
    // A run pays one currency (#144): the one asked for, else that of the soonest payable payment.
    const currency =
      input.body.currency ??
      (
        await payable
          .select('r.currency')
          .orderBy('r.due_on')
          .orderBy('r.id')
          .limit(1)
          .executeTakeFirst()
      )?.currency ??
      'GBP';
    // What can be paid is chosen first and only then limited, so payments
    // that cannot be paid at the front of the queue never crowd it out (#238).
    const take = await payable
      .select(['r.id', 'r.payee_party_id'])
      .where('r.currency', '=', currency)
      .orderBy('r.due_on')
      .orderBy('r.id')
      .limit(MAX_RUN_ITEMS)
      .forUpdate('r')
      .execute();
    if (take.length === 0) throw refuse('nothingToPay');
    // What is left out, and why: reported, not locked.
    const others = await waiting
      .select(['r.id', 'r.payee_party_id', 'r.currency'])
      .select((eb) => eb.fn<boolean>('finance.payee_payable', ['r.payee_party_id']).as('payable'))
      .where((eb) =>
        eb.or([
          eb.not(eb.fn<boolean>('finance.payee_payable', ['r.payee_party_id'])),
          eb('r.currency', '<>', currency),
        ]),
      )
      .orderBy('r.due_on')
      .orderBy('r.id')
      .limit(MAX_RUN_ITEMS)
      .execute();
    const elsewhere = others.filter((request) => request.payable);

    const held = others.filter((request) => !request.payable);
    const approved =
      held.length === 0
        ? []
        : await db
            .selectFrom('finance.bank_account_version')
            .select('payee_party_id')
            .where('status', '=', 'approved')
            // Details that others replaced stay approved, but are not waiting for anything.
            .where('active_from', '>', new Date())
            .where(
              'payee_party_id',
              'in',
              held.map((request) => request.payee_party_id),
            )
            .execute();
    const cooling = new Set(approved.map((version) => version.payee_party_id));

    const tenantId = await tenantOf(tx);
    const { id } = await db
      .insertInto('finance.payment_run')
      .values({ tenant_id: tenantId, created_by: context.membership.id, currency })
      .returning('id')
      .executeTakeFirstOrThrow();
    const names = await deps.payeeNames(
      tx,
      take.map((request) => request.payee_party_id),
    );
    await db
      .insertInto('finance.payment_run_item')
      .values(
        take.map((request) => ({
          tenant_id: tenantId,
          run_id: id,
          request_id: request.id,
          payee_name: heldName(names.get(request.payee_party_id)),
        })),
      )
      .execute();
    await context.audit.record({
      action: 'finance.payment_run.created',
      entityId: id,
      changes: { 'finance.payment_run.status': { after: 'draft' } },
    });
    return {
      ...(await view(tx, context, id)),
      skipped: [
        ...held.map((request) => ({
          requestId: request.id,
          reason: cooling.has(request.payee_party_id)
            ? ('cooling_off' as const)
            : ('no_bank_details' as const),
        })),
        ...elsewhere.map((request) => ({
          requestId: request.id,
          reason: 'other_currency' as const,
        })),
      ],
    };
  }

  async function submitPaymentRun({ tx, context, input }: Args<RunParams>): Promise<PaymentRun> {
    const { runId } = input.params;
    const row = await lockRun(tx, runId);
    if (row.status !== 'draft') throw refuse('runNotDraft');
    if (row.created_by !== context.membership.id) throw refuse('runNotYours');
    const db = financeDb(tx);
    const total = await db
      .selectFrom('finance.payment_run_item')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<string>('amount_minor'), eb.lit(0)).as('total'))
      .where('run_id', '=', runId)
      .executeTakeFirstOrThrow();
    const requestId = await context.workflow.request({
      definitionKey: PAYMENT_RUN_WORKFLOW,
      stepId: PAYMENT_RUN_STEP,
      // The run's total, which the organisation's delegated authority for payments covers or not.
      governed: { action: 'payment', amountMinor: Number(total.total), currency: row.currency },
    });
    await checked(() =>
      db
        .insertInto('finance.payment_run_approval')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          payment_run_id: runId,
          approval_request_id: requestId,
        }))
        .execute(),
    );
    await checked(() =>
      db
        .updateTable('finance.payment_run')
        .set({ status: 'submitted' })
        .where('id', '=', runId)
        .execute(),
    );
    await context.audit.record({
      action: 'finance.payment_run.submitted',
      entityId: runId,
      changes: { 'finance.payment_run.status': { before: 'draft', after: 'submitted' } },
    });
    return view(tx, context, runId);
  }

  /** The pending approval request of a submitted run, or a refusal. */
  async function pendingRequest(tx: Tx, row: RunRow): Promise<string> {
    const requestId = (await requestsOf(tx, [row.id])).get(row.id);
    if (row.status !== 'submitted' || requestId === undefined) throw refuse('runNotSubmitted');
    return requestId;
  }

  async function approvePaymentRun({ tx, context, input }: Args<RunParams>): Promise<PaymentRun> {
    const row = await lockRun(tx, input.params.runId);
    await context.workflow.decide(await pendingRequest(tx, row), { outcome: 'approve' });
    return view(tx, context, row.id);
  }

  async function rejectPaymentRun({
    tx,
    context,
    input,
  }: Args<RunParams & { body: { reasonCode: RejectionReason } }>): Promise<PaymentRun> {
    const row = await lockRun(tx, input.params.runId);
    const requestId = await pendingRequest(tx, row);
    const { reasonCode } = input.body;
    await context.workflow.decide(requestId, { outcome: 'reject', reasonCode });
    await cancel(tx, context, row);
    return view(tx, context, row.id);
  }

  async function releasePaymentRun({ tx, context, input }: Args<RunParams>): Promise<PaymentFile> {
    const { vault } = deps;
    if (vault === undefined) throw refuse('notSetUp');
    const { runId } = input.params;
    const row = await lockRun(tx, runId);
    if (row.status !== 'submitted' && row.status !== 'released') throw refuse('runNotSubmitted');

    const db = financeDb(tx);
    const tenantId = await tenantOf(tx);
    const items = await db
      .selectFrom('finance.payment_run_item as i')
      .innerJoin('finance.payment_request as r', 'r.id', 'i.request_id')
      .innerJoin('finance.bank_account_version as v', 'v.id', 'i.bank_account_version_id')
      .select((eb) => [
        'i.request_id',
        'i.amount_minor',
        eb.cast<string>('r.due_on', 'text').as('due_on'),
        'v.id',
        'v.kind',
        'v.country',
        'v.bic',
        'v.account_name',
        'v.sort_code',
        'v.account_number',
        'v.roll_number',
        'v.bank_code',
        'v.key_version',
      ])
      .where('i.run_id', '=', runId)
      .orderBy('r.due_on')
      .orderBy('i.request_id')
      .execute();
    const lines = items.map((item): PaymentLine => {
      const details = openDetails(vault, { ...item, tenantId });
      if (details === undefined) throw refuse('detailsDeleted');
      return {
        ...details,
        amountMinor: Number(item.amount_minor),
        reference: bankReferenceOf(item.request_id),
        dueOn: item.due_on,
      };
    });
    const csv = paymentFile(lines, currencyOf(row.currency));
    const sha256 = deps.sha256(csv);
    const released = await checked(() =>
      db
        .updateTable('finance.payment_run')
        .set({ status: 'released', release_count: row.release_count + 1, file_sha256: sha256 })
        .where('id', '=', runId)
        .returning(['release_count'])
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'finance.payment_run.released',
      entityId: runId,
      changes: {
        // Saved again, the run was released already: what changes is the count and the file.
        ...(row.status === 'released'
          ? {}
          : { 'finance.payment_run.status': { before: row.status, after: 'released' } }),
        'finance.payment_run.release_count': {
          before: row.release_count,
          after: released.release_count,
        },
        'finance.payment_run.file_sha256': {
          before: row.file_sha256?.toString('hex') ?? null,
          after: sha256.toString('hex'),
        },
      },
    });
    return {
      fileName: `payment-run-${runId.slice(0, 8)}-${String(released.release_count)}.csv`,
      csv,
      sha256: sha256.toString('hex'),
      releaseCount: released.release_count,
    };
  }

  async function markPaymentRunPaid({
    tx,
    context,
    input,
  }: Args<RunParams & { body: { paidOn: string } }>): Promise<PaymentRun> {
    const { runId } = input.params;
    const row = await lockRun(tx, runId);
    if (row.status === 'paid' || row.status === 'cancelled') throw refuse('runClosed');
    if (row.status !== 'released') throw refuse('runNotReleased');
    // Today where the funder is, not where the server is (#1137).
    if (input.body.paidOn > (await funderToday(tx))) {
      throw fieldProblem(deps)('paidOn', financeMessages.paidOn);
    }
    const db = financeDb(tx);
    await checked(() =>
      db
        .updateTable('finance.payment_run')
        .set({ status: 'paid', paid_on: input.body.paidOn })
        .where('id', '=', runId)
        .execute(),
    );
    const paid = await db
      .updateTable('finance.payment_request')
      .set({ status: 'paid' })
      .where('id', 'in', (eb) =>
        eb.selectFrom('finance.payment_run_item').select('request_id').where('run_id', '=', runId),
      )
      .returning('id')
      .execute();
    await context.audit.record({
      action: 'finance.payment_run.paid',
      entityId: runId,
      changes: {
        'finance.payment_run.status': { before: 'released', after: 'paid' },
        'finance.payment_run.paid_on': { after: input.body.paidOn },
        'finance.payment_request.status': { after: `paid:${String(paid.length)}` },
      },
    });
    return view(tx, context, runId);
  }

  async function cancelPaymentRun({ tx, context, input }: Args<RunParams>): Promise<PaymentRun> {
    const row = await lockRun(tx, input.params.runId);
    if (row.status === 'paid' || row.status === 'cancelled') throw refuse('runClosed');
    const requestId = (await requestsOf(tx, [row.id])).get(row.id);
    if (requestId !== undefined) {
      const [approval] = [
        ...(
          await approvalSummaries(tx, context.membership, PAYMENT_RUN_STEP, [requestId])
        ).values(),
      ];
      if (approval?.status === 'pending') {
        // Only whoever asked can withdraw the request. Cancelled by anyone else, the run
        // would go and leave its request waiting in the approvers' lists, where nobody
        // could ever decide it.
        if (row.created_by !== context.membership.id) throw refuse('runWaitingNotYours');
        await context.workflow.withdraw(requestId, 'no_longer_needed');
      }
    }
    await cancel(tx, context, row);
    return view(tx, context, row.id);
  }

  /**
   * Takes one payment out of a draft run (#731), so a payment somebody has
   * queried need not hold up the rest. It waits again for another run. The
   * run's last payment stays: a run with nothing in it is cancelled instead.
   */
  async function leaveOutOfPaymentRun({
    tx,
    context,
    input,
  }: Args<{ params: { runId: string; requestId: string } }>): Promise<PaymentRun> {
    const { runId, requestId } = input.params;
    const row = await lockRun(tx, runId);
    if (row.status === 'paid' || row.status === 'cancelled') throw refuse('runClosed');
    if (row.status !== 'draft') throw refuse('runNotDraft');
    const db = financeDb(tx);
    const items = await db
      .selectFrom('finance.payment_run_item')
      .select('request_id')
      .where('run_id', '=', runId)
      .execute();
    if (!items.some((item) => item.request_id === requestId)) throw deps.notFound();
    if (items.length === 1) throw refuse('runLastPayment');
    await checked(() =>
      db
        .deleteFrom('finance.payment_run_item')
        .where('run_id', '=', runId)
        .where('request_id', '=', requestId)
        .execute(),
    );
    await context.audit.record({
      action: 'finance.payment_run.payment_left_out',
      entityId: runId,
      changes: { 'finance.payment_run_item.request_id': { before: requestId } },
    });
    return view(tx, context, runId);
  }

  return {
    listPaymentRuns,
    getPaymentRun,
    createPaymentRun,
    submitPaymentRun,
    approvePaymentRun,
    rejectPaymentRun,
    releasePaymentRun,
    markPaymentRunPaid,
    cancelPaymentRun,
    leaveOutOfPaymentRun,
  };
}
