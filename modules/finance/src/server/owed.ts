// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money owed back: recording it, agreeing dates, what comes in and closing
// it (ADR 0073). Every change locks the row, so two changes to one debt run
// one after the other. Money that came from a grant is recorded there too,
// in the same transaction, so the grant and Payments never disagree.

import { funderToday } from '@pixel-scientists/db';

import {
  financeMessages,
  financeRefusals,
  type FinanceMessage,
  type FinanceRefusal,
  type OwedChange,
  type OwedClose,
  type OwedDetail,
  type OwedDue,
  type OwedChoices,
  type OwedChoicesQuery,
  type OwedInput,
  type OwedList,
  type OwedOverview,
  type OwedPlanInput,
  type OwedReceiptInput,
  type OwedShow,
} from '../contracts/index.ts';
import {
  changesBetween,
  constraintOf,
  fieldProblem,
  financeDb,
  type Args,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
} from './context.ts';
import { GRANT_SOURCE, owedReads } from './owed-read.ts';
import { owedReminderHandlers } from './owed-reminders.ts';
import { owedSettingsHandlers, readOwedSettings } from './owed-settings.ts';
import { writeOffHandlers } from './owed-write-offs.ts';
import { currenciesOf } from './requests.ts';

export interface OwedParams {
  readonly params: { readonly owedId: string };
}

type ReceiptParams = { readonly params: { readonly owedId: string; readonly receiptId: string } };

export type OwedRow = Awaited<ReturnType<ReturnType<typeof owedRows>['locked']>>;

/** Reads one amount owed for a change to it. */
export function owedRows(deps: FinanceDependencies) {
  const refuse = (code: FinanceRefusal): Error => deps.refuse(409, financeRefusals[code]);

  /** The row, locked, whatever its status, with what is left of it and whether a write-off waits. */
  async function locked(tx: Tx, owedId: string) {
    const db = financeDb(tx);
    const row = await db
      .selectFrom('finance.owed')
      .select((eb) => [
        'id',
        'reference',
        'payer_party_id',
        'kind_key',
        'amount_minor',
        'currency',
        eb.cast<string>('agreed_on', 'text').as('agreed_on'),
        'reason',
        'source_module',
        'source_id',
        'status',
        'close_reason',
      ])
      .where('id', '=', owedId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const { received } = await db
      .selectFrom('finance.owed_receipt')
      .select((eb) => eb.fn.sum<string | null>('amount_minor').as('received'))
      .where('owed_id', '=', owedId)
      .where('status', '=', 'recorded')
      .executeTakeFirstOrThrow();
    const writeOffs = await db
      .selectFrom('finance.owed_write_off')
      .select('status')
      .where('owed_id', '=', owedId)
      .execute();
    return {
      ...row,
      receivedMinor: Number(received ?? 0),
      leftMinor: Number(row.amount_minor) - Number(received ?? 0),
      writeOffWaiting: writeOffs.some(({ status }) => status === 'requested'),
      writeOffAsked: writeOffs.length > 0,
    };
  }

  /** The same, which must be open. */
  async function open(tx: Tx, owedId: string) {
    const row = await locked(tx, owedId);
    if (row.status !== 'open') throw refuse('owedClosed');
    return row;
  }

  /** The same, with something still to come in and no write-off waiting. */
  async function stillOwed(tx: Tx, owedId: string) {
    const row = await open(tx, owedId);
    if (row.leftMinor <= 0) throw refuse('owedSettled');
    if (row.writeOffWaiting) throw refuse('owedWriteOffWaiting');
    return row;
  }

  return { refuse, locked, open, stillOwed };
}

/** The first number of the references the server gives, such as `OWED-0001`. */
const REFERENCE_PREFIX = 'OWED-';

/** Holds other new records back until this one is saved. */
async function lockNewRecords(tx: Tx): Promise<void> {
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn('pg_advisory_xact_lock', [
          eb.fn('hashtextextended', [
            eb.fn('concat', [
              eb.cast(eb.fn('app.current_tenant_id', []), 'text'),
              eb.cast(eb.val(':finance.owed_reference'), 'text'),
            ]),
            eb.cast(eb.val(0), 'bigint'),
          ]),
        ])
        .as('locked'),
    )
    .execute();
}

/** What is still owed on each of these grants, as it is recorded already. */
async function owedOnGrants(
  tx: Tx,
  grantIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (grantIds.length === 0) return new Map();
  const rows = await financeDb(tx)
    .selectFrom('finance.owed as o')
    .select((eb) => [
      'o.source_id',
      'o.amount_minor',
      eb
        .selectFrom('finance.owed_receipt as r')
        .select((sub) => sub.fn.sum<string | null>('r.amount_minor').as('received'))
        .whereRef('r.owed_id', '=', 'o.id')
        .where('r.status', '=', 'recorded')
        .as('received'),
    ])
    .where('o.source_module', '=', GRANT_SOURCE.module)
    .where('o.source_kind', '=', GRANT_SOURCE.kind)
    .where('o.source_id', 'in', [...grantIds])
    .where('o.status', '=', 'open')
    .execute();
  const owed = new Map<string, number>();
  for (const row of rows) {
    const left = Number(row.amount_minor) - Number(row.received ?? 0);
    owed.set(row.source_id ?? '', (owed.get(row.source_id ?? '') ?? 0) + left);
  }
  return owed;
}

/** Records money that came in for what is owed. A linked repayment is the same money on its grant. */
async function addReceipt(
  tx: Tx,
  context: Pick<FinanceContext, 'audit' | 'membership'>,
  receipt: {
    readonly owedId: string;
    readonly receivedOn: string;
    readonly amountMinor: number;
    readonly reference: string | null;
    readonly note: string;
    readonly linkedId: string | null;
  },
): Promise<void> {
  const { owedId, receivedOn, amountMinor, reference, note, linkedId } = receipt;
  const { id } = await financeDb(tx)
    .insertInto('finance.owed_receipt')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      owed_id: owedId,
      received_on: receivedOn,
      amount_minor: amountMinor,
      reference,
      note,
      linked_id: linkedId,
      created_by: context.membership.id,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  await context.audit.record({
    action: 'finance.owed.received',
    entityId: owedId,
    changes: {
      'finance.owed_receipt.id': { after: id },
      'finance.owed_receipt.received_on': { after: receivedOn },
      'finance.owed_receipt.amount_minor': { after: amountMinor },
    },
  });
}

/** What is owed on a grant, as its own page pays it off (#1221), in that request's transaction. */
export const financeOwedOnGrant = {
  /** Each amount still owed on it, the first agreed first. Locked where it is about to be paid. */
  async open(
    tx: Tx,
    grantId: string,
    lock: boolean,
  ): Promise<
    readonly {
      readonly id: string;
      readonly leftMinor: number;
      readonly writeOffWaiting: boolean;
    }[]
  > {
    const db = financeDb(tx);
    const rows = await db
      .selectFrom('finance.owed')
      .select(['id', 'amount_minor'])
      .where('source_module', '=', GRANT_SOURCE.module)
      .where('source_kind', '=', GRANT_SOURCE.kind)
      .where('source_id', '=', grantId)
      .where('status', '=', 'open')
      .orderBy('agreed_on')
      .orderBy('created_at')
      .orderBy('id')
      .$if(lock, (query) => query.forUpdate())
      .execute();
    if (rows.length === 0) return [];
    const ids = rows.map(({ id }) => id);
    // Read after the lock, so that what came in while it was waited for is counted.
    const receipts = await db
      .selectFrom('finance.owed_receipt')
      .select((eb) => ['owed_id', eb.fn.sum<string>('amount_minor').as('received')])
      .where('owed_id', 'in', ids)
      .where('status', '=', 'recorded')
      .groupBy('owed_id')
      .execute();
    const waiting = await db
      .selectFrom('finance.owed_write_off')
      .select('owed_id')
      .where('owed_id', 'in', ids)
      .where('status', '=', 'requested')
      .execute();
    const received = new Map(receipts.map((row) => [row.owed_id, Number(row.received)]));
    const held = new Set(waiting.map((row) => row.owed_id));
    return rows
      .map(({ id, amount_minor }) => ({
        id,
        leftMinor: Number(amount_minor) - (received.get(id) ?? 0),
        writeOffWaiting: held.has(id),
      }))
      .filter(({ leftMinor }) => leftMinor > 0);
  },

  /** Counts a repayment the grant has just recorded as money that came in for what is owed. */
  settle: (
    tx: Tx,
    context: Pick<FinanceContext, 'audit' | 'membership'>,
    paid: {
      readonly owedId: string;
      readonly repaymentId: string;
      readonly amountMinor: number;
      readonly receivedOn: string;
      readonly reference: string | null;
    },
  ): Promise<void> =>
    addReceipt(tx, context, {
      owedId: paid.owedId,
      receivedOn: paid.receivedOn,
      amountMinor: paid.amountMinor,
      reference: paid.reference,
      note: '',
      linkedId: paid.repaymentId,
    }),
};

/** The next free reference. The lock keeps two records made at once from taking the same one. */
async function nextReference(tx: Tx): Promise<string> {
  await lockNewRecords(tx);
  const rows = await financeDb(tx)
    .selectFrom('finance.owed')
    .select('reference')
    .where('reference', 'like', `${REFERENCE_PREFIX}%`)
    .execute();
  const last = rows.reduce((most, { reference }) => {
    const number = /^OWED-(\d{1,9})$/.exec(reference)?.[1];
    return number === undefined ? most : Math.max(most, Number(number));
  }, 0);
  return `${REFERENCE_PREFIX}${String(last + 1).padStart(4, '0')}`;
}

export function owedHandlers(deps: FinanceDependencies) {
  const field = fieldProblem(deps);
  const reads = owedReads(deps);
  const rows = owedRows(deps);
  const { refuse } = rows;
  const answer = (tx: Tx, context: FinanceContext, owedId: string): Promise<OwedDetail> =>
    reads.detail(tx, context, owedId);

  const getOwedOverview = ({ tx }: Args<unknown>): Promise<OwedOverview> => reads.overview(tx);

  const listOwed = ({
    tx,
    input,
  }: Args<{
    query: {
      show: OwedShow;
      kind?: string | undefined;
      payer?: string | undefined;
      grant?: string | undefined;
      q: string;
      page: number;
    };
  }>): Promise<OwedList> => reads.list(tx, input.query);

  const getOwed = ({ tx, context, input }: Args<OwedParams>): Promise<OwedDetail> =>
    answer(tx, context, input.params.owedId);

  async function getOwedChoices({
    tx,
    input: { query },
  }: Args<{ query: OwedChoicesQuery }>): Promise<OwedChoices> {
    const from = query.grant === undefined ? null : await deps.grants.one(tx, query.grant);
    const payerId = query.payer ?? from?.payerId;
    const name =
      payerId === undefined ? undefined : (await deps.payeeNames(tx, [payerId])).get(payerId);
    const known = payerId !== undefined && name !== undefined;
    const grants = known ? await deps.grants.ofPayer(tx, payerId) : [];
    const owed = await owedOnGrants(
      tx,
      grants.map(({ id }) => id),
    );
    return {
      payer: known ? { id: payerId, name } : null,
      currencies: await currenciesOf(tx),
      grants: grants.map((grant) => ({ ...grant, owedMinor: owed.get(grant.id) ?? 0 })),
    };
  }

  /** A date the organisation has reached. */
  async function reached(tx: Tx, on: string, name: string, message: FinanceMessage) {
    if (on > (await funderToday(tx))) throw field(name, message);
  }

  /** The kind is one of the organisation's, and not archived unless it is the one it has. */
  async function checkKind(tx: Tx, key: string, kept?: string) {
    const kind = (await readOwedSettings(tx)).kinds.find((entry) => entry.key === key);
    if (kind === undefined || (kind.archived && key !== kept)) {
      throw field('kindKey', financeMessages.owedKind);
    }
  }

  async function addPlan(
    tx: Tx,
    context: FinanceContext,
    plan: { owedId: string; version: number; reason: string; dates: readonly OwedDue[] },
  ) {
    const db = financeDb(tx);
    const { id } = await db
      .insertInto('finance.owed_plan')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        owed_id: plan.owedId,
        version: plan.version,
        reason: plan.reason,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('finance.owed_due')
      .values((eb) =>
        plan.dates.map((due) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          plan_id: id,
          due_on: due.dueOn,
          amount_minor: due.amountMinor,
        })),
      )
      .execute();
  }

  async function createOwed({
    tx,
    context,
    input,
  }: Args<{ body: OwedInput }>): Promise<OwedDetail> {
    const { body } = input;
    if (!(await deps.payeeNames(tx, [body.payerPartyId])).has(body.payerPartyId)) {
      throw field('payerPartyId', financeMessages.owedPayer);
    }
    await checkKind(tx, body.kindKey);
    await reached(tx, body.agreedOn, 'agreedOn', financeMessages.owedAgreedOn);
    if (body.grantId !== null) {
      const grant = (await deps.grants.ofPayer(tx, body.payerPartyId)).find(
        ({ id }) => id === body.grantId,
      );
      if (grant === undefined) throw field('grantId', financeMessages.owedGrant);
      if (grant.currency !== body.currency) throw field('currency', financeMessages.owedCurrency);
      if (body.amountMinor > grant.paidMinor - grant.repaidMinor) {
        throw field('amountMinor', financeMessages.owedGrantUnpaid);
      }
      // The same money is owed once, however many records it is split over (#1143).
      await lockNewRecords(tx);
      const owed = (await owedOnGrants(tx, [grant.id])).get(grant.id) ?? 0;
      if (body.amountMinor > grant.paidMinor - grant.repaidMinor - owed) {
        throw field('amountMinor', financeMessages.owedGrantOwed);
      }
    }
    const reference = body.reference ?? (await nextReference(tx));
    const values = {
      reference,
      payer_party_id: body.payerPartyId,
      kind_key: body.kindKey,
      amount_minor: body.amountMinor,
      currency: body.currency,
      agreed_on: body.agreedOn,
      reason: body.reason,
      source_module: body.grantId === null ? null : GRANT_SOURCE.module,
      source_kind: body.grantId === null ? null : GRANT_SOURCE.kind,
      source_id: body.grantId,
    };
    let owedId: string;
    try {
      ({ id: owedId } = await financeDb(tx)
        .insertInto('finance.owed')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...values,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      throw constraintOf(error) === 'owed_reference_once'
        ? field('reference', financeMessages.owedReferenceTaken)
        : error;
    }
    await addPlan(tx, context, { owedId, version: 1, reason: '', dates: body.dates });
    await context.audit.record({
      action: 'finance.owed.created',
      entityId: owedId,
      subjectPartyId: body.payerPartyId,
      changes: changesBetween('finance.owed', {}, values, ['reason']),
    });
    return answer(tx, context, owedId);
  }

  async function changeOwed({
    tx,
    context,
    input,
  }: Args<OwedParams & { body: OwedChange }>): Promise<OwedDetail> {
    const { owedId } = input.params;
    const { body } = input;
    const row = await rows.open(tx, owedId);
    await checkKind(tx, body.kindKey, row.kind_key);
    await reached(tx, body.agreedOn, 'agreedOn', financeMessages.owedAgreedOn);
    const after = {
      reference: body.reference,
      kind_key: body.kindKey,
      agreed_on: body.agreedOn,
      reason: body.reason,
    };
    const changes = changesBetween('finance.owed', row, after, ['reason']);
    if (Object.keys(changes).length === 0) return answer(tx, context, owedId);
    try {
      await financeDb(tx)
        .updateTable('finance.owed')
        .set({ ...after, updated_by: context.membership.id })
        .where('id', '=', owedId)
        .execute();
    } catch (error) {
      throw constraintOf(error) === 'owed_reference_once'
        ? field('reference', financeMessages.owedReferenceTaken)
        : error;
    }
    await context.audit.record({
      action: 'finance.owed.changed',
      entityId: owedId,
      changes,
      ...(row.reason === body.reason ? {} : { earlier: { 'finance.owed.reason': row.reason } }),
    });
    return answer(tx, context, owedId);
  }

  async function planOwed({
    tx,
    context,
    input,
  }: Args<OwedParams & { body: OwedPlanInput }>): Promise<OwedDetail> {
    const { owedId } = input.params;
    const { dates, reason } = input.body;
    const row = await rows.stillOwed(tx, owedId);
    if (dates.reduce((sum, due) => sum + due.amountMinor, 0) !== Number(row.amount_minor)) {
      throw field('dates', financeMessages.owedTotal);
    }
    const { version } = await financeDb(tx)
      .selectFrom('finance.owed_plan')
      .select((eb) => eb.fn.max<number>('version').as('version'))
      .where('owed_id', '=', owedId)
      .executeTakeFirstOrThrow();
    await addPlan(tx, context, { owedId, version: version + 1, reason, dates });
    await context.audit.record({
      action: 'finance.owed.planned',
      entityId: owedId,
      changes: { 'finance.owed_plan.version': { before: version, after: version + 1 } },
    });
    return answer(tx, context, owedId);
  }

  async function receiveOwed({
    tx,
    context,
    input,
  }: Args<OwedParams & { body: OwedReceiptInput }>): Promise<OwedDetail> {
    const { owedId } = input.params;
    const { receivedOn, amountMinor, reference, note } = input.body;
    const row = await rows.stillOwed(tx, owedId);
    await reached(tx, receivedOn, 'receivedOn', financeMessages.owedReceivedOn);
    if (amountMinor > row.leftMinor) throw field('amountMinor', financeMessages.owedOver);
    let linkedId: string | null = null;
    if (row.source_module === GRANT_SOURCE.module && row.source_id !== null) {
      const repaid = await deps.grants.repaid(tx, context, {
        grantId: row.source_id,
        amountMinor,
        receivedOn,
        reference: reference ?? row.reference,
      });
      if (repaid === 'over') throw field('amountMinor', financeMessages.owedGrantRepaid);
      linkedId = repaid.id;
    }
    await addReceipt(tx, context, {
      owedId,
      receivedOn,
      amountMinor,
      reference,
      note,
      linkedId,
    });
    return answer(tx, context, owedId);
  }

  async function voidOwedReceipt({ tx, context, input }: Args<ReceiptParams>): Promise<OwedDetail> {
    const { owedId, receiptId } = input.params;
    const row = await rows.open(tx, owedId);
    if (row.writeOffWaiting) throw refuse('owedWriteOffWaiting');
    const db = financeDb(tx);
    const receipt = await db
      .selectFrom('finance.owed_receipt')
      .select(['id', 'amount_minor', 'linked_id', 'status'])
      .where('id', '=', receiptId)
      .where('owed_id', '=', owedId)
      .executeTakeFirst();
    if (receipt === undefined) throw deps.notFound();
    if (receipt.status === 'voided') throw refuse('owedReceiptVoided');
    if (receipt.linked_id !== null) await deps.grants.unpaid(tx, context, receipt.linked_id);
    await db
      .updateTable('finance.owed_receipt')
      // The database sets the time itself.
      .set({ status: 'voided', voided_at: new Date(), voided_by: context.membership.id })
      .where('id', '=', receiptId)
      .execute();
    await context.audit.record({
      action: 'finance.owed.receipt_voided',
      entityId: owedId,
      changes: {
        'finance.owed_receipt.id': { after: receiptId },
        'finance.owed_receipt.status': { before: 'recorded', after: 'voided' },
      },
    });
    return answer(tx, context, owedId);
  }

  async function cancelOwed({
    tx,
    context,
    input,
  }: Args<OwedParams & { body: OwedClose }>): Promise<OwedDetail> {
    const { owedId } = input.params;
    const row = await rows.open(tx, owedId);
    if (row.receivedMinor > 0) throw refuse('owedReceivedKept');
    if (row.writeOffWaiting) throw refuse('owedWriteOffWaiting');
    // Somebody meant another person to agree, so one person does not end it alone (#1139).
    if (row.writeOffAsked) throw refuse('owedWriteOffAsked');
    await financeDb(tx)
      .updateTable('finance.owed')
      .set({
        status: 'cancelled',
        close_reason: input.body.reason,
        closed_at: new Date(),
        closed_by: context.membership.id,
        updated_by: context.membership.id,
      })
      .where('id', '=', owedId)
      .execute();
    await context.audit.record({
      action: 'finance.owed.cancelled',
      entityId: owedId,
      changes: { 'finance.owed.status': { before: 'open', after: 'cancelled' } },
    });
    return answer(tx, context, owedId);
  }

  async function reopenOwed({ tx, context, input }: Args<OwedParams>): Promise<OwedDetail> {
    const { owedId } = input.params;
    const row = await rows.locked(tx, owedId);
    if (row.status === 'open') throw refuse('owedNotClosed');
    if (row.source_module === GRANT_SOURCE.module && row.source_id !== null) {
      await lockNewRecords(tx);
      const grant = await deps.grants.one(tx, row.source_id);
      const owed = (await owedOnGrants(tx, [row.source_id])).get(row.source_id) ?? 0;
      if (grant !== null && row.leftMinor > grant.paidMinor - grant.repaidMinor - owed) {
        throw refuse('owedAgain');
      }
    }
    await financeDb(tx)
      .updateTable('finance.owed')
      .set({
        status: 'open',
        close_reason: '',
        closed_at: null,
        closed_by: null,
        updated_by: context.membership.id,
      })
      .where('id', '=', owedId)
      .execute();
    await context.audit.record({
      action: 'finance.owed.reopened',
      entityId: owedId,
      changes: {
        'finance.owed.status': { before: row.status, after: 'open' },
        'finance.owed.close_reason': { before: row.close_reason, after: '' },
      },
    });
    return answer(tx, context, owedId);
  }

  return {
    getOwedOverview,
    listOwed,
    getOwed,
    getOwedChoices,
    createOwed,
    changeOwed,
    planOwed,
    receiveOwed,
    voidOwedReceipt,
    cancelOwed,
    reopenOwed,
    ...owedSettingsHandlers(deps),
    ...owedReminderHandlers(deps, rows, answer),
    ...writeOffHandlers(deps, rows, answer),
  };
}
