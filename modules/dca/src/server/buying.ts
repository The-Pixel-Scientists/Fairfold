// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Buying: what a project needs, its quotes, and the supplier put forward.
// The supplier is approved when the last approval lands, in that member's
// own request (rule 9): nothing here runs on a timer. The approval engine
// refuses whoever asked, and the database settles an ask only as its
// approval request settled.

import { currencyOf } from '@pixel-scientists/domain/platform';
import type { rejectionReasons } from '@pixel-scientists/domain/workflow';

import {
  dcaMessages,
  dcaRefusals,
  MAX_QUOTES,
  PURCHASE_STEP,
  PURCHASE_WORKFLOW,
  purchaseProblems,
  PURCHASES_PAGE_SIZE,
  purchaseState,
  purchaseWarnings,
  type ApprovalInput,
  type BuyingRule,
  type DcaSettings,
  type Purchase,
  type PurchaseApproval,
  type PurchaseApprovalStatus,
  type PurchaseChange,
  type PurchaseInput,
  type PurchaseList,
  type PurchaseRow,
  type PurchaseShow,
  type PurchaseWarning,
  type QuoteInput,
} from '../contracts/index.ts';
import {
  changesBetween,
  dcaDb,
  fieldProblem,
  iso,
  isoOrNull,
  matches,
  pageOf,
  refusing,
  type Args,
  type DcaContext,
  type DcaDependencies,
  type Tx,
} from './context.ts';
import { readDocuments } from './documents.ts';
import { mayUse, readSettings, wordOf } from './settings.ts';
import { ruleInTotal, ruleOf } from './work.ts';

export interface PurchaseParams {
  readonly params: { readonly purchaseId: string };
}

type AskParams = {
  readonly params: { readonly purchaseId: string; readonly purchaseApprovalId: string };
};

export interface PurchaseListQuery {
  readonly q: string;
  readonly show: PurchaseShow;
  readonly project?: string | undefined;
  readonly page: number;
}

/** In words, so an audit event names the field and never its value. */
const UNKEPT = ['need', 'cancel_reason'];

/** Every purchase, newest first, or one of them, or a project's. */
async function readRows(
  deps: DcaDependencies,
  tx: Tx,
  settings: DcaSettings,
  only: { readonly id?: string; readonly projectId?: string | undefined } = {},
) {
  const db = dcaDb(tx);
  let query = db
    .selectFrom('dca.purchase as p')
    .innerJoin('dca.project as j', 'j.id', 'p.project_id')
    // The one approved, or waiting: a purchase has one at a time.
    .leftJoin('dca.purchase_approval as a', (join) =>
      join.onRef('a.purchase_id', '=', 'p.id').on('a.status', 'in', ['requested', 'applied']),
    )
    .leftJoin('dca.quote as q', 'q.id', 'a.quote_id')
    .leftJoin('dca.contract as c', 'c.purchase_id', 'p.id');
  if (only.id !== undefined) query = query.where('p.id', '=', only.id);
  if (only.projectId !== undefined) query = query.where('p.project_id', '=', only.projectId);
  const rows = await query
    .select((eb) => [
      'p.id',
      'p.project_id',
      'p.title',
      'p.need',
      'p.category_key',
      'p.estimate_minor',
      eb.cast<string | null>('p.needed_by', 'text').as('needed_by'),
      'p.cancelled_at',
      'p.cancel_reason',
      'p.created_at',
      'p.updated_at',
      'j.reference as project_reference',
      'j.name as project_name',
      'j.currency',
      'j.closed_at as project_closed_at',
      'a.status as approval_status',
      'a.amount_minor as approved_minor',
      'q.supplier_party_id',
      'c.id as contract_id',
      'c.reference as contract_reference',
      eb
        .selectFrom('dca.quote as n')
        .whereRef('n.purchase_id', '=', 'p.id')
        .select((inner) => inner.fn.countAll<string>().as('count'))
        .as('quotes'),
    ])
    .orderBy('p.created_at', 'desc')
    .orderBy('p.id')
    .execute();
  // One rate for each currency, read once.
  const rules = new Map<string, BuyingRule>();
  const ruleAt = async (amountMinor: number, currency: string) => {
    const key = `${currency}/${String(amountMinor)}`;
    const rule = rules.get(key) ?? (await ruleOf(deps, tx, settings, amountMinor, currency));
    rules.set(key, rule);
    return rule;
  };
  const found = [];
  for (const row of rows) {
    const amountMinor = row.approved_minor === null ? null : Number(row.approved_minor);
    const estimateMinor = Number(row.estimate_minor);
    const rule = await ruleAt(amountMinor ?? estimateMinor, row.currency);
    const quotes = Number(row.quotes ?? 0);
    found.push({
      ...row,
      amountMinor,
      estimateMinor,
      rule,
      quotes,
      state: purchaseState({
        cancelled: row.cancelled_at !== null,
        contracted: row.contract_id !== null,
        approval: row.approval_status as 'requested' | 'applied' | null,
        quotes,
        wanted: rule.quotes,
      }),
    });
  }
  return found;
}

type PurchaseFacts = Awaited<ReturnType<typeof readRows>>[number];

const toRow = (
  settings: DcaSettings,
  row: PurchaseFacts,
  names: ReadonlyMap<string, string>,
): PurchaseRow => ({
  id: row.id,
  project: {
    id: row.project_id,
    reference: row.project_reference,
    name: row.project_name,
    closed: row.project_closed_at !== null,
  },
  title: row.title,
  category: wordOf(settings, 'costCategories', row.category_key),
  currency: currencyOf(row.currency),
  estimateMinor: row.estimateMinor,
  neededBy: row.needed_by,
  state: row.state,
  quotes: row.quotes,
  quotesWanted: row.rule.quotes,
  supplier:
    row.supplier_party_id === null
      ? null
      : { id: row.supplier_party_id, name: names.get(row.supplier_party_id) ?? '' },
  amountMinor: row.amountMinor,
  createdAt: iso(row.created_at),
});

/** How many purchases of open projects are in each state, for the landing page. */
export async function purchaseCounts(deps: DcaDependencies, tx: Tx, settings: DcaSettings) {
  const rows = (await readRows(deps, tx, settings)).filter((row) => row.project_closed_at === null);
  const count = (...states: readonly PurchaseFacts['state'][]) =>
    rows.filter((row) => states.includes(row.state)).length;
  return {
    purchasesQuoting: count('quoting'),
    purchasesWaiting: count('waiting'),
    purchasesApproved: count('approved'),
  };
}

export function purchaseHandlers(deps: DcaDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, dcaRefusals);

  async function readPurchase(
    tx: Tx,
    { membership }: Pick<DcaContext, 'membership'>,
    purchaseId: string,
  ): Promise<Purchase> {
    const settings = await readSettings(tx);
    const [row] = await readRows(deps, tx, settings, { id: purchaseId });
    if (row === undefined) throw deps.notFound();
    const db = dcaDb(tx);
    const quotes = await db
      .selectFrom('dca.quote')
      .select((eb) => [
        'id',
        'supplier_party_id',
        'amount_minor',
        eb.cast<string>('received_on', 'text').as('received_on'),
        eb.cast<string | null>('valid_until', 'text').as('valid_until'),
        'note',
      ])
      .where('purchase_id', '=', purchaseId)
      .orderBy('amount_minor')
      .orderBy('id')
      .execute();
    const asks = await db
      .selectFrom('dca.purchase_approval as a')
      .innerJoin('dca.quote as q', 'q.id', 'a.quote_id')
      .innerJoin('app.approval_request as r', 'r.id', 'a.approval_request_id')
      .select([
        'a.id',
        'a.quote_id',
        'a.amount_minor',
        'a.quotes_held',
        'a.quotes_wanted',
        'a.warnings',
        'a.reason',
        'a.status',
        'a.approval_request_id',
        'a.created_at',
        'a.created_by',
        'a.settled_at',
        'a.settled_by',
        'q.supplier_party_id',
        'r.required_approvals',
      ])
      .where('a.purchase_id', '=', purchaseId)
      .orderBy('a.created_at', 'desc')
      .orderBy('a.id')
      .execute();
    const decisions =
      asks.length === 0
        ? []
        : await db
            .selectFrom('app.approval_decision')
            .select(['request_id', 'decided_by', 'outcome'])
            .where(
              'request_id',
              'in',
              asks.map((ask) => ask.approval_request_id),
            )
            .execute();
    const suppliers = await deps.partyNames(tx, [
      ...quotes.map((quote) => quote.supplier_party_id),
      ...(row.supplier_party_id === null ? [] : [row.supplier_party_id]),
    ]);
    const members = await deps.memberNames(
      tx,
      asks.flatMap((ask) =>
        ask.settled_by === null ? [ask.created_by] : [ask.created_by, ask.settled_by],
      ),
    );
    const supplierOf = (id: string) => ({ id, name: suppliers.get(id) ?? '' });
    const today = await deps.today(tx);
    const facts = quotes.map((quote) => ({
      id: quote.id,
      amountMinor: Number(quote.amount_minor),
      validUntil: quote.valid_until,
    }));
    const mayDecide =
      membership.permissions.has('platform.approvals.decide') &&
      membership.permissions.has('dca.purchases.approve');
    const quoteList = [];
    for (const [index, quote] of quotes.entries()) {
      const chosen = facts[index];
      if (chosen === undefined) continue;
      quoteList.push({
        id: quote.id,
        supplier: supplierOf(quote.supplier_party_id),
        amountMinor: chosen.amountMinor,
        receivedOn: quote.received_on,
        validUntil: quote.valid_until,
        note: quote.note,
        warnings: purchaseProblems(
          facts,
          chosen,
          await ruleOf(deps, tx, settings, chosen.amountMinor, row.currency),
          row.estimateMinor,
          today,
          await ruleInTotal(
            deps,
            tx,
            { settings, today },
            {
              supplierId: quote.supplier_party_id,
              amountMinor: chosen.amountMinor,
              currency: row.currency,
              contractId: row.contract_id,
            },
          ),
        ),
      });
    }
    return {
      ...toRow(settings, row, suppliers),
      need: row.need,
      rule: row.rule,
      quoteList,
      approvals: asks.map((ask): PurchaseApproval => {
        const own = decisions.filter((entry) => entry.request_id === ask.approval_request_id);
        const waiting = ask.status === 'requested';
        return {
          id: ask.id,
          quoteId: ask.quote_id,
          supplier: supplierOf(ask.supplier_party_id),
          amountMinor: Number(ask.amount_minor),
          quotesHeld: ask.quotes_held,
          quotesWanted: ask.quotes_wanted,
          warnings: ask.warnings.filter((code): code is PurchaseWarning =>
            (purchaseWarnings as readonly string[]).includes(code),
          ),
          reason: ask.reason,
          status: ask.status as PurchaseApprovalStatus,
          approvals: own.filter((entry) => entry.outcome === 'approve').length,
          requiredApprovals: ask.required_approvals,
          canDecide:
            waiting &&
            mayDecide &&
            ask.created_by !== membership.id &&
            !own.some((entry) => entry.decided_by === membership.id),
          canWithdraw: waiting && ask.created_by === membership.id,
          requestedBy: members.get(ask.created_by) ?? null,
          createdAt: iso(ask.created_at),
          settledBy: ask.settled_by === null ? null : (members.get(ask.settled_by) ?? null),
          settledAt: isoOrNull(ask.settled_at),
        };
      }),
      contract:
        row.contract_id === null || row.contract_reference === null
          ? null
          : { id: row.contract_id, reference: row.contract_reference },
      cancelReason: row.cancel_reason,
      updatedAt: iso(row.updated_at),
      documents: await readDocuments(deps, tx, { purchaseId }),
    };
  }

  const getPurchase = ({ tx, context, input }: Args<PurchaseParams>) =>
    readPurchase(tx, context, input.params.purchaseId);

  async function listPurchases({
    tx,
    input,
  }: Args<{ query: PurchaseListQuery }>): Promise<PurchaseList> {
    const { q, show, project, page } = input.query;
    const settings = await readSettings(tx);
    const rows = await readRows(deps, tx, settings, { projectId: project });
    const names = await deps.partyNames(
      tx,
      rows.flatMap((row) => (row.supplier_party_id === null ? [] : [row.supplier_party_id])),
    );
    const found = rows
      .map((row) => toRow(settings, row, names))
      .filter((row) => {
        if (show === 'all') return true;
        if (show !== 'open')
          return (
            row.state === show &&
            (project !== undefined ||
              !row.project.closed ||
              show === 'contracted' ||
              show === 'cancelled')
          );
        return row.state !== 'contracted' && row.state !== 'cancelled' && !row.project.closed;
      })
      .filter((row) =>
        matches(q, row.title, row.project.name, row.project.reference, row.supplier?.name),
      );
    const shown = pageOf(found, page, PURCHASES_PAGE_SIZE);
    return {
      purchases: shown.rows,
      total: found.length,
      page: shown.page,
      pageSize: PURCHASES_PAGE_SIZE,
    };
  }

  async function checkCategory(tx: Tx, key: string, had: string | null) {
    if (!mayUse(await readSettings(tx), 'costCategories', key, had)) {
      throw field('categoryKey', dcaMessages.category);
    }
  }

  const written = (body: PurchaseChange) => ({
    title: body.title,
    need: body.need,
    category_key: body.categoryKey,
    estimate_minor: body.estimateMinor,
    needed_by: body.neededBy,
  });

  async function createPurchase({
    tx,
    context,
    input,
  }: Args<{ body: PurchaseInput }>): Promise<Purchase> {
    const { projectId, ...body } = input.body;
    const db = dcaDb(tx);
    const project = await db
      .selectFrom('dca.project')
      .select('closed_at')
      .where('id', '=', projectId)
      .executeTakeFirst();
    if (project?.closed_at !== null) throw field('projectId', dcaMessages.project);
    await checkCategory(tx, body.categoryKey, null);
    const values = written(body);
    const { id } = await refused(() =>
      db
        .insertInto('dca.purchase')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          project_id: projectId,
          ...values,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'dca.purchase.created',
      entityId: id,
      changes: {
        'dca.purchase.project_id': { after: projectId },
        ...changesBetween('dca.purchase', {}, values, UNKEPT),
      },
    });
    return readPurchase(tx, context, id);
  }

  /** The purchase's row, locked, so two members changing it at once wait for each other. */
  async function locked(tx: Tx, purchaseId: string) {
    const row = await dcaDb(tx)
      .selectFrom('dca.purchase')
      .select((eb) => [
        'id',
        'project_id',
        'title',
        'need',
        'category_key',
        'estimate_minor',
        eb.cast<string | null>('needed_by', 'text').as('needed_by'),
        'cancelled_at',
      ])
      .where('id', '=', purchaseId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.cancelled_at !== null) throw deps.refuse(409, dcaRefusals.purchaseCancelled);
    return { ...row, estimate_minor: Number(row.estimate_minor) };
  }

  async function updatePurchase({
    tx,
    context,
    input,
  }: Args<PurchaseParams & { body: PurchaseChange }>): Promise<Purchase> {
    const { purchaseId } = input.params;
    const before = await locked(tx, purchaseId);
    await checkCategory(tx, input.body.categoryKey, before.category_key);
    const values = written(input.body);
    const changes = changesBetween('dca.purchase', before, values, UNKEPT);
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        dcaDb(tx)
          .updateTable('dca.purchase')
          .set({ ...values, updated_by: context.membership.id })
          .where('id', '=', purchaseId)
          .execute(),
      );
      await context.audit.record({
        action: 'dca.purchase.changed',
        entityId: purchaseId,
        changes,
      });
    }
    return readPurchase(tx, context, purchaseId);
  }

  async function cancelPurchase({
    tx,
    context,
    input,
  }: Args<PurchaseParams & { body: { reason: string } }>): Promise<Purchase> {
    const { purchaseId } = input.params;
    await locked(tx, purchaseId);
    const contract = await dcaDb(tx)
      .selectFrom('dca.contract')
      .select('id')
      .where('purchase_id', '=', purchaseId)
      .executeTakeFirst();
    if (contract !== undefined) throw deps.refuse(409, dcaRefusals.purchaseContracted);
    await refused(() =>
      dcaDb(tx)
        .updateTable('dca.purchase')
        .set({
          // The database sets the time itself.
          cancelled_at: new Date(),
          cancelled_by: context.membership.id,
          cancel_reason: input.body.reason,
          updated_by: context.membership.id,
        })
        .where('id', '=', purchaseId)
        .execute(),
    );
    await context.audit.record({ action: 'dca.purchase.cancelled', entityId: purchaseId });
    return readPurchase(tx, context, purchaseId);
  }

  async function addQuote({
    tx,
    context,
    input,
  }: Args<PurchaseParams & { body: QuoteInput }>): Promise<Purchase> {
    const { purchaseId } = input.params;
    const { supplierId, amountMinor, receivedOn, validUntil, note } = input.body;
    await locked(tx, purchaseId);
    if (!(await deps.partyNames(tx, [supplierId])).has(supplierId)) {
      throw field('supplierId', dcaMessages.supplier);
    }
    if (receivedOn > (await deps.today(tx))) throw field('receivedOn', dcaMessages.quoteDate);
    const db = dcaDb(tx);
    const { count } = await db
      .selectFrom('dca.quote')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('purchase_id', '=', purchaseId)
      .executeTakeFirstOrThrow();
    if (Number(count) >= MAX_QUOTES) throw deps.refuse(409, dcaRefusals.quoteLimit);
    const { id } = await refused(() =>
      db
        .insertInto('dca.quote')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          purchase_id: purchaseId,
          supplier_party_id: supplierId,
          amount_minor: amountMinor,
          received_on: receivedOn,
          valid_until: validUntil,
          note,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'dca.purchase.quote_added',
      entityId: purchaseId,
      subjectPartyId: supplierId,
      changes: {
        'dca.quote.id': { after: id },
        'dca.quote.amount_minor': { after: amountMinor },
      },
    });
    return readPurchase(tx, context, purchaseId);
  }

  async function removeQuote({
    tx,
    context,
    input,
  }: Args<{ params: { purchaseId: string; quoteId: string } }>): Promise<Purchase> {
    const { purchaseId, quoteId } = input.params;
    await locked(tx, purchaseId);
    const db = dcaDb(tx);
    const row = await db
      .selectFrom('dca.quote')
      .select(['supplier_party_id', 'amount_minor'])
      .where('id', '=', quoteId)
      .where('purchase_id', '=', purchaseId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    // One that was ever put forward stays: the ask it was part of is a record.
    const asked = await db
      .selectFrom('dca.purchase_approval')
      .select('id')
      .where('quote_id', '=', quoteId)
      .executeTakeFirst();
    if (asked !== undefined) throw deps.refuse(409, dcaRefusals.quoteAsked);
    await refused(() => db.deleteFrom('dca.quote').where('id', '=', quoteId).execute());
    await context.audit.record({
      action: 'dca.purchase.quote_removed',
      entityId: purchaseId,
      subjectPartyId: row.supplier_party_id,
      changes: {
        'dca.quote.id': { before: quoteId },
        'dca.quote.amount_minor': { before: Number(row.amount_minor) },
      },
    });
    return readPurchase(tx, context, purchaseId);
  }

  async function requestPurchase({
    tx,
    context,
    input,
  }: Args<PurchaseParams & { body: ApprovalInput }>): Promise<Purchase> {
    const { purchaseId } = input.params;
    const { quoteId, reason } = input.body;
    await locked(tx, purchaseId);
    const purchase = await readPurchase(tx, context, purchaseId);
    if (purchase.project.closed) throw deps.refuse(409, dcaRefusals.projectClosed);
    if (purchase.state === 'waiting' || purchase.state === 'approved') {
      throw deps.refuse(409, dcaRefusals.purchaseSettled);
    }
    if (purchase.contract !== null) throw deps.refuse(409, dcaRefusals.purchaseContracted);
    const quote = purchase.quoteList.find((entry) => entry.id === quoteId);
    if (quote === undefined) throw field('quoteId', dcaMessages.quote);
    const rule = await ruleOf(
      deps,
      tx,
      await readSettings(tx),
      quote.amountMinor,
      purchase.currency,
    );
    // One the rule alone lets through may still need it with what else the supplier has had.
    if (!rule.approval && !quote.warnings.includes('supplier_total'))
      throw deps.refuse(409, dcaRefusals.noApprovalNeeded);
    const requestId = await context.workflow.request({
      definitionKey: PURCHASE_WORKFLOW,
      stepId: PURCHASE_STEP,
    });
    const { id } = await refused(() =>
      dcaDb(tx)
        .insertInto('dca.purchase_approval')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          purchase_id: purchaseId,
          quote_id: quoteId,
          amount_minor: quote.amountMinor,
          quotes_held: purchase.quoteList.length,
          quotes_wanted: rule.quotes,
          warnings: quote.warnings,
          reason,
          approval_request_id: requestId,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'dca.purchase.approval_requested',
      entityId: purchaseId,
      subjectPartyId: quote.supplier.id,
      changes: {
        'dca.purchase_approval.id': { after: id },
        'dca.purchase_approval.quote_id': { after: quoteId },
        'dca.purchase_approval.amount_minor': { after: quote.amountMinor },
        ...(quote.warnings.length === 0
          ? {}
          : { 'dca.purchase_approval.warnings': { after: quote.warnings } }),
      },
    });
    return readPurchase(tx, context, purchaseId);
  }

  /** The ask on a locked purchase, which must still be waiting. */
  async function waiting(tx: Tx, { purchaseId, purchaseApprovalId }: AskParams['params']) {
    await locked(tx, purchaseId);
    const row = await dcaDb(tx)
      .selectFrom('dca.purchase_approval as a')
      .innerJoin('dca.quote as q', 'q.id', 'a.quote_id')
      .select(['a.id', 'a.status', 'a.approval_request_id', 'q.supplier_party_id'])
      .where('a.id', '=', purchaseApprovalId)
      .where('a.purchase_id', '=', purchaseId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status !== 'requested') throw deps.refuse(409, dcaRefusals.approvalSettled);
    return row;
  }

  const actions = {
    applied: 'dca.purchase.approved',
    rejected: 'dca.purchase.rejected',
    withdrawn: 'dca.purchase.withdrawn',
  } as const;

  async function settle(
    tx: Tx,
    context: DcaContext,
    purchaseId: string,
    ask: { readonly id: string; readonly supplier_party_id: string },
    status: keyof typeof actions,
  ) {
    await refused(() =>
      dcaDb(tx)
        .updateTable('dca.purchase_approval')
        // The database sets the time itself.
        .set({ status, settled_at: new Date(), settled_by: context.membership.id })
        .where('id', '=', ask.id)
        .execute(),
    );
    await context.audit.record({
      action: actions[status],
      entityId: purchaseId,
      subjectPartyId: ask.supplier_party_id,
      changes: { 'dca.purchase_approval.id': { after: ask.id } },
    });
  }

  async function approvePurchase({ tx, context, input }: Args<AskParams>): Promise<Purchase> {
    const { purchaseId } = input.params;
    const ask = await waiting(tx, input.params);
    const decided = await context.workflow.decide(ask.approval_request_id, {
      outcome: 'approve',
    });
    if (decided.status === 'approved') await settle(tx, context, purchaseId, ask, 'applied');
    return readPurchase(tx, context, purchaseId);
  }

  async function rejectPurchase({
    tx,
    context,
    input,
  }: Args<
    AskParams & { body: { reasonCode: (typeof rejectionReasons)[number] } }
  >): Promise<Purchase> {
    const { purchaseId } = input.params;
    const ask = await waiting(tx, input.params);
    await context.workflow.decide(ask.approval_request_id, {
      outcome: 'reject',
      reasonCode: input.body.reasonCode,
    });
    await settle(tx, context, purchaseId, ask, 'rejected');
    return readPurchase(tx, context, purchaseId);
  }

  async function withdrawPurchase({ tx, context, input }: Args<AskParams>): Promise<Purchase> {
    const { purchaseId } = input.params;
    const ask = await waiting(tx, input.params);
    await context.workflow.withdraw(ask.approval_request_id, 'no_longer_needed');
    await settle(tx, context, purchaseId, ask, 'withdrawn');
    return readPurchase(tx, context, purchaseId);
  }

  return {
    listPurchases,
    createPurchase,
    getPurchase,
    updatePurchase,
    cancelPurchase,
    addQuote,
    removeQuote,
    requestPurchase,
    approvePurchase,
    rejectPurchase,
    withdrawPurchase,
  };
}
