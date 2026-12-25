// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Expense claims. The server works out every amount paid at a rate, so a
// claim cannot say a mile cost more than the organisation pays. A member
// checks a claim against its receipts and asks for approval; another
// approves it through the shared approvals (ADR 0038). Nobody checks or
// approves a claim of their own. Paying is recorded, never made (ADR 0041).

import { funderToday } from '@pixel-scientists/db';
import type { FileView } from '@pixel-scientists/domain/files';

import type {
  Claim,
  ClaimChange,
  ClaimInput,
  ClaimItem,
  ClaimPage,
  ClaimQuery,
  ClaimStatus,
  DecideClaim,
  PayClaim,
} from '../contracts/index.ts';
import { EXPENSE_STEP, EXPENSE_WORKFLOW } from '../contracts/index.ts';
import {
  PAGE,
  encodeCursor,
  helpers,
  iso,
  pastMoment,
  tenantOf,
  toMillisecond,
  unique,
  volunteersDb,
  type Args,
  type Tx,
  type VolunteersContext,
  type VolunteersDependencies,
} from './context.ts';
import { volunteerTeller } from './notices.ts';
import { receiptRules, receiptsOf, type OnReceipt } from './receipts.ts';
import { readLists, readRules } from './settings.ts';

export interface ClaimParams {
  readonly params: { readonly claimId: string };
}

/** A claim's lines, by claim id. */
export async function readLines(
  tx: Tx,
  claimIds: readonly string[],
): Promise<ReadonlyMap<string, ClaimItem[]>> {
  const lines = new Map<string, ClaimItem[]>(claimIds.map((id) => [id, []]));
  if (claimIds.length === 0) return lines;
  const rows = await volunteersDb(tx)
    .selectFrom('volunteers.expense_item as i')
    .innerJoin('volunteers.list_item as k', 'k.id', 'i.kind_id')
    .select((eb) => [
      'i.id',
      'i.claim_id',
      'i.kind_id',
      'k.name',
      'k.unit',
      eb.cast<string>('i.spent_on', 'text').as('spent_on'),
      'i.detail',
      'i.quantity',
      'i.amount_minor',
      'i.receipt_seen',
    ])
    .where('i.claim_id', 'in', unique(claimIds))
    .orderBy('i.position')
    .execute();
  for (const row of rows) {
    lines.get(row.claim_id)?.push({
      id: row.id,
      kind: { id: row.kind_id, name: row.name, unit: row.unit },
      spentOn: row.spent_on,
      detail: row.detail,
      quantity: row.quantity,
      amountMinor: Number(row.amount_minor),
      receiptSeen: row.receipt_seen,
    });
  }
  return lines;
}

/** The rules that hold whoever makes the claim. */
export function claimRules(deps: VolunteersDependencies) {
  const { refuse, field, now } = helpers(deps);
  const tell = volunteerTeller(deps);

  /** Each line with its amount worked out, and what they come to. */
  async function priced(tx: Tx, input: ClaimChange) {
    if ((await readRules(tx))?.takes_expenses !== true) throw refuse('noExpenses');
    const today = await funderToday(tx, now());
    const kinds = new Map(
      (await readLists(tx))
        .filter((item) => item.list === 'expense_kind' && item.archived_at === null)
        .map((item) => [item.id, item]),
    );
    const lines = input.items.map((item, position) => {
      const at = `items.${String(position)}`;
      const kind = kinds.get(item.kindId);
      if (kind === undefined) throw field(`${at}.kindId`, 'itemGone');
      if (item.spentOn > today) throw field(`${at}.spentOn`, 'futureDay');
      const line = {
        kind_id: item.kindId,
        position,
        spent_on: item.spentOn,
        detail: item.detail,
      };
      if (kind.rate_minor !== null) {
        if (item.quantity === null) throw field(`${at}.quantity`, 'rateNeeds');
        return {
          ...line,
          quantity: item.quantity,
          amount_minor: item.quantity * Number(kind.rate_minor),
        };
      }
      if (item.amountMinor === null || item.amountMinor === 0) {
        throw field(`${at}.amountMinor`, 'amountNeeded');
      }
      return { ...line, quantity: null, amount_minor: item.amountMinor };
    });
    return { lines, total: lines.reduce((sum, line) => sum + line.amount_minor, 0) };
  }

  async function writeLines(
    tx: Tx,
    context: VolunteersContext,
    claimId: string,
    lines: Awaited<ReturnType<typeof priced>>['lines'],
  ): Promise<void> {
    await volunteersDb(tx)
      .insertInto('volunteers.expense_item')
      .values((eb) =>
        lines.map((line) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          claim_id: claimId,
          ...line,
          created_by: context.membership.id,
        })),
      )
      .execute();
  }

  async function make(
    tx: Tx,
    context: VolunteersContext,
    volunteerId: string,
    input: ClaimChange,
  ): Promise<string> {
    const { lines, total } = await priced(tx, input);
    const { currency } = await tenantOf(tx);
    const { id } = await volunteersDb(tx)
      .insertInto('volunteers.expense_claim')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        volunteer_id: volunteerId,
        currency,
        total_minor: total,
        note: input.note,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeLines(tx, context, id, lines);
    await context.audit.record({
      action: 'volunteers.expense_claim.made',
      entityId: id,
      changes: { 'volunteers.expense_claim.total_minor': { after: total } },
    });
    return id;
  }

  async function lock(tx: Tx, claimId: string, volunteerId?: string) {
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.expense_claim')
      .select([
        'id',
        'volunteer_id',
        'status',
        'total_minor',
        'approval_request_id',
        'currency',
        'created_at',
      ])
      .where('id', '=', claimId)
      .$if(volunteerId !== undefined, (query) =>
        query.where('volunteer_id', '=', volunteerId ?? ''),
      )
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  type ClaimRow = Awaited<ReturnType<typeof lock>>;

  /** Moves a claim on, with its audit event. */
  async function setStatus(
    tx: Tx,
    context: VolunteersContext,
    row: Pick<ClaimRow, 'id' | 'status' | 'volunteer_id'>,
    status: Exclude<ClaimStatus, 'claimed'>,
    action: Parameters<VolunteersContext['audit']['record']>[0]['action'],
    values: {
      readonly return_note?: string;
      readonly approval_request_id?: string;
      readonly paid_on?: string;
      readonly paid_by?: string;
      readonly paid_reference?: string;
    } = {},
  ): Promise<void> {
    await volunteersDb(tx)
      .updateTable('volunteers.expense_claim')
      .set({ status, ...values, updated_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action,
      entityId: row.id,
      changes: { 'volunteers.expense_claim.status': { before: row.status, after: status } },
    });
    // Being checked is not news, and nor is taking back a claim of your own.
    if (status !== 'asked' && status !== 'withdrawn') {
      await tell(tx, context, [{ volunteerId: row.volunteer_id, kind: 'claim' }]);
    }
  }

  /** Writes a claim again, and sends it in again if it had been sent back. */
  async function change(
    tx: Tx,
    context: VolunteersContext,
    row: ClaimRow,
    input: ClaimChange,
  ): Promise<void> {
    if (row.status !== 'claimed' && row.status !== 'returned') throw refuse('claimAsked');
    const { lines, total } = await priced(tx, input);
    const db = volunteersDb(tx);
    await db.deleteFrom('volunteers.expense_item').where('claim_id', '=', row.id).execute();
    await db
      .updateTable('volunteers.expense_claim')
      .set({
        status: 'claimed',
        total_minor: total,
        note: input.note,
        return_note: '',
        updated_by: context.membership.id,
      })
      .where('id', '=', row.id)
      .execute();
    await writeLines(tx, context, row.id, lines);
    await context.audit.record({
      action: 'volunteers.expense_claim.changed',
      entityId: row.id,
      changes: {
        'volunteers.expense_claim.total_minor': { before: Number(row.total_minor), after: total },
        'volunteers.expense_claim.status': { before: row.status, after: 'claimed' },
      },
    });
  }

  return { make, lock, change, setStatus };
}

export function expenseHandlers(deps: VolunteersDependencies) {
  const { refuse, field, place, now, personOf } = helpers(deps);
  const rules = claimRules(deps);
  const receipts = receiptRules(deps);

  /** Refuses a member who would check, approve or pay a claim of their own. */
  async function notOwn(tx: Tx, context: VolunteersContext, volunteerId: string): Promise<void> {
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.volunteer')
      .select('person_id')
      .where('id', '=', volunteerId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.person_id === (await deps.personFor(tx, context.session.userId))) {
      throw refuse('claimOwn');
    }
  }

  async function approvalOf(
    tx: Tx,
    context: VolunteersContext,
    requestId: string,
    ownClaim: boolean,
  ): Promise<Claim['approval']> {
    const db = volunteersDb(tx);
    const request = await db
      .selectFrom('app.approval_request')
      .select(['id', 'status', 'requested_by', 'requested_at', 'required_approvals'])
      .where('id', '=', requestId)
      .executeTakeFirst();
    if (request === undefined) return null;
    const decisions = await db
      .selectFrom('app.approval_decision')
      .select(['decided_by', 'outcome'])
      .where('request_id', '=', requestId)
      .execute();
    const { id, permissions } = context.membership;
    const own = request.requested_by === id;
    const names = await deps.memberNames(tx, [request.requested_by]);
    return {
      requestId: request.id,
      status: request.status,
      approvals: decisions.filter((decision) => decision.outcome === 'approve').length,
      requiredApprovals: request.required_approvals,
      askedBy: names.get(request.requested_by) ?? null,
      askedAt: iso(request.requested_at),
      canDecide:
        request.status === 'pending' &&
        !own &&
        !ownClaim &&
        permissions.has('volunteers.expenses.approve') &&
        !decisions.some((decision) => decision.decided_by === id),
      own,
    };
  }

  const claims = (tx: Tx) =>
    volunteersDb(tx)
      .selectFrom('volunteers.expense_claim as c')
      .innerJoin('volunteers.volunteer as v', 'v.id', 'c.volunteer_id')
      .select((eb) => [
        'c.id',
        'c.volunteer_id',
        'v.person_id',
        'c.status',
        'c.currency',
        'c.total_minor',
        'c.created_at',
        eb.cast<string | null>('c.paid_on', 'text').as('paid_on'),
        eb
          .selectFrom('volunteers.expense_item as i')
          .select((inner) => inner.fn.countAll<string>().as('n'))
          .whereRef('i.claim_id', '=', 'c.id')
          .as('items'),
      ]);

  async function toClaim(tx: Tx, context: VolunteersContext, claimId: string): Promise<Claim> {
    const row = await claims(tx)
      .select(['c.note', 'c.return_note', 'c.approval_request_id', 'c.paid_reference'])
      .select('c.updated_at')
      .where('c.id', '=', claimId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const names = await deps.people(tx, [row.person_id]);
    const mine = await deps.personFor(tx, context.session.userId);
    return {
      id: row.id,
      volunteerId: row.volunteer_id,
      person: personOf(names, row.person_id),
      status: row.status as ClaimStatus,
      currency: row.currency,
      totalMinor: Number(row.total_minor),
      items: Number(row.items ?? 0),
      claimedAt: iso(row.created_at),
      paidOn: row.paid_on,
      note: row.note,
      returnNote: row.return_note,
      lines: (await readLines(tx, [claimId])).get(claimId) ?? [],
      receipts: [...((await receiptsOf(tx, [claimId])).get(claimId) ?? [])],
      paidReference: row.paid_reference,
      approval:
        row.approval_request_id === null
          ? null
          : await approvalOf(tx, context, row.approval_request_id, row.person_id === mine),
      updatedAt: iso(row.updated_at),
    };
  }

  async function listExpenseClaims({ tx, input }: Args<{ query: ClaimQuery }>): Promise<ClaimPage> {
    const { status, volunteer, cursor } = input.query;
    const after = place(cursor);
    const steps = await volunteersDb(tx)
      .selectFrom('volunteers.expense_claim')
      .select((eb) => ['status', eb.fn.countAll<string>().as('n')])
      .$if(volunteer !== undefined, (query) => query.where('volunteer_id', '=', volunteer ?? ''))
      .groupBy('status')
      .execute();
    const at = (step: ClaimStatus) => Number(steps.find((row) => row.status === step)?.n ?? 0);
    const rows = await claims(tx)
      .$if(status !== undefined, (query) => query.where('c.status', '=', status ?? ''))
      .$if(volunteer !== undefined, (query) => query.where('c.volunteer_id', '=', volunteer ?? ''))
      .$if(after !== null, (query) =>
        query.where((eb) =>
          pastMoment(eb, 'c.created_at', 'c.id', '<', after ?? { at: '', id: '' }),
        ),
      )
      .orderBy((eb) => toMillisecond(eb, 'c.created_at'), 'desc')
      .orderBy('c.id')
      .limit(PAGE + 1)
      .execute();
    const page = rows.slice(0, PAGE);
    const last = page.at(-1);
    const names = await deps.people(tx, unique(page.map((row) => row.person_id)));
    return {
      counts: { claimed: at('claimed'), asked: at('asked'), approved: at('approved') },
      items: page.map((row) => ({
        id: row.id,
        volunteerId: row.volunteer_id,
        person: personOf(names, row.person_id),
        status: row.status as ClaimStatus,
        currency: row.currency,
        totalMinor: Number(row.total_minor),
        items: Number(row.items ?? 0),
        claimedAt: iso(row.created_at),
        paidOn: row.paid_on,
      })),
      total: status === undefined ? steps.reduce((sum, row) => sum + Number(row.n), 0) : at(status),
      nextCursor:
        rows.length > PAGE && last !== undefined
          ? encodeCursor({ at: iso(last.created_at), id: last.id })
          : null,
    };
  }

  async function makeExpenseClaim({
    tx,
    context,
    input,
  }: Args<{ body: ClaimInput }>): Promise<Claim> {
    const { volunteerId, ...claim } = input.body;
    await notOwn(tx, context, volunteerId);
    return toClaim(tx, context, await rules.make(tx, context, volunteerId, claim));
  }

  async function getExpenseClaim({ tx, context, input }: Args<ClaimParams>): Promise<Claim> {
    return toClaim(tx, context, input.params.claimId);
  }

  /** The claim to work on, once it is certain it is somebody else's. */
  async function held(tx: Tx, context: VolunteersContext, claimId: string) {
    const row = await rules.lock(tx, claimId);
    await notOwn(tx, context, row.volunteer_id);
    return row;
  }

  async function changeExpenseClaim({
    tx,
    context,
    input,
  }: Args<ClaimParams & { body: ClaimChange }>): Promise<Claim> {
    const row = await held(tx, context, input.params.claimId);
    await rules.change(tx, context, row, input.body);
    return toClaim(tx, context, row.id);
  }

  async function addClaimReceipt({
    tx,
    context,
    input,
  }: Args<ClaimParams & { body: { name: string; bytes: Uint8Array } }>): Promise<FileView> {
    const row = await held(tx, context, input.params.claimId);
    return receipts.add(tx, context, row, input.body);
  }

  async function downloadClaimReceipt({ tx, context, input }: Args<{ params: OnReceipt }>) {
    return receipts.send(tx, context, input.params, { audit: true });
  }

  async function removeClaimReceipt({
    tx,
    context,
    input,
  }: Args<{ params: OnReceipt }>): Promise<undefined> {
    const row = await held(tx, context, input.params.claimId);
    return receipts.remove(tx, context, row, input.params.fileId);
  }

  async function returnExpenseClaim({
    tx,
    context,
    input,
  }: Args<ClaimParams & { body: { note: string } }>): Promise<Claim> {
    const row = await held(tx, context, input.params.claimId);
    if (row.status !== 'claimed') throw refuse('claimNotReady');
    await rules.setStatus(tx, context, row, 'returned', 'volunteers.expense_claim.returned', {
      return_note: input.body.note,
    });
    return toClaim(tx, context, row.id);
  }

  async function checkExpenseClaim({
    tx,
    context,
    input,
  }: Args<ClaimParams & { body: { receiptsSeen: readonly string[] } }>): Promise<Claim> {
    const row = await held(tx, context, input.params.claimId);
    if (row.status !== 'claimed') throw refuse('claimNotReady');
    const seen = new Set(input.body.receiptsSeen);
    const db = volunteersDb(tx);
    for (const line of (await readLines(tx, [row.id])).get(row.id) ?? []) {
      if (line.receiptSeen === seen.has(line.id)) continue;
      await db
        .updateTable('volunteers.expense_item')
        .set({ receipt_seen: seen.has(line.id) })
        .where('id', '=', line.id)
        .execute();
    }
    const { person_id: subjectPartyId } = await db
      .selectFrom('volunteers.volunteer')
      .select('person_id')
      .where('id', '=', row.volunteer_id)
      .executeTakeFirstOrThrow();
    const requestId = await context.workflow.request({
      definitionKey: EXPENSE_WORKFLOW,
      stepId: EXPENSE_STEP,
      subjectPartyId,
    });
    await rules.setStatus(tx, context, row, 'asked', 'volunteers.expense_claim.checked', {
      approval_request_id: requestId,
    });
    return toClaim(tx, context, row.id);
  }

  async function decideExpenseClaim({
    tx,
    context,
    input,
  }: Args<ClaimParams & { body: DecideClaim }>): Promise<Claim> {
    const row = await held(tx, context, input.params.claimId);
    if (row.status !== 'asked' || row.approval_request_id === null) throw refuse('claimNotReady');
    const decided = await context.workflow.decide(
      row.approval_request_id,
      input.body.outcome === 'approve'
        ? { outcome: 'approve' }
        : { outcome: 'reject', reasonCode: 'other' },
    );
    if (decided.status === 'approved') {
      await rules.setStatus(tx, context, row, 'approved', 'volunteers.expense_claim.approved');
    }
    if (decided.status === 'rejected') {
      await rules.setStatus(tx, context, row, 'refused', 'volunteers.expense_claim.refused');
    }
    return toClaim(tx, context, row.id);
  }

  async function takeBackExpenseClaim({ tx, context, input }: Args<ClaimParams>): Promise<Claim> {
    const row = await held(tx, context, input.params.claimId);
    if (row.status !== 'asked' || row.approval_request_id === null) throw refuse('claimNotReady');
    await context.workflow.withdraw(row.approval_request_id, 'changes_needed');
    await volunteersDb(tx)
      .updateTable('volunteers.expense_claim')
      .set({
        status: 'claimed',
        approval_request_id: null,
        updated_by: context.membership.id,
      })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'volunteers.expense_claim.changed',
      entityId: row.id,
      changes: { 'volunteers.expense_claim.status': { before: 'asked', after: 'claimed' } },
    });
    return toClaim(tx, context, row.id);
  }

  async function payExpenseClaim({
    tx,
    context,
    input,
  }: Args<ClaimParams & { body: PayClaim }>): Promise<Claim> {
    const row = await held(tx, context, input.params.claimId);
    if (row.status !== 'approved') throw refuse('claimNotReady');
    if (input.body.paidOn > (await funderToday(tx, now()))) throw field('paidOn', 'futureDay');
    await rules.setStatus(tx, context, row, 'paid', 'volunteers.expense_claim.paid', {
      paid_on: input.body.paidOn,
      paid_by: context.membership.id,
      paid_reference: input.body.reference,
    });
    return toClaim(tx, context, row.id);
  }

  return {
    listExpenseClaims,
    makeExpenseClaim,
    getExpenseClaim,
    changeExpenseClaim,
    addClaimReceipt,
    downloadClaimReceipt,
    removeClaimReceipt,
    /** One receipt, for an upload sent again with the same key. */
    readReceiptAgain: receipts.again,
    returnExpenseClaim,
    checkExpenseClaim,
    decideExpenseClaim,
    takeBackExpenseClaim,
    payExpenseClaim,
  };
}
