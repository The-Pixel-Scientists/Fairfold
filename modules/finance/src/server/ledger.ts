// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Finance system references and the ledger export (issue 206, migration
// 0302). A payee's or a payment's reference is Payments' own; a grant's
// comes from the grant tool through the platform, with the instalments still
// to pay (ADR 0016). Exporting reads payees' names, so it is audited.

import { currencyOf, totalsByCurrency } from '@pixel-scientists/domain/platform';

import { DEFAULT_LEDGER_LAYOUT, financeRefusals, MAX_EXPORT_ROWS } from '../contracts/index.ts';
import type {
  LedgerExport,
  LedgerExportQuery,
  LedgerLayout,
  LedgerLayoutAnswer,
  LedgerRow,
  ReferenceAnswer,
  ReferenceInput,
  ReferenceSubject,
} from '../contracts/index.ts';
import {
  changesBetween,
  financeDb,
  iso,
  type Args,
  type FinanceDependencies,
  type LedgerGrant,
  type Tx,
} from './context.ts';
import { NEVER } from './last-changes.ts';
import { ledgerCsv } from './ledger-csv.ts';

const UNIQUE_VIOLATION = '23505';
const isTaken = (error: unknown) => (error as { code?: unknown }).code === UNIQUE_VIOLATION;

type Subject = { subject: ReferenceSubject; subjectId: string };

const subjectColumn = (subject: ReferenceSubject) =>
  subject === 'payee' ? 'payee_party_id' : 'payment_request_id';

export function ledgerHandlers(deps: FinanceDependencies) {
  /** The reference row, or none; a subject the tenant does not hold is not found. */
  async function referenceOf(tx: Tx, { subject, subjectId }: Subject) {
    if (subject === 'payee') {
      if (!(await deps.payeeNames(tx, [subjectId])).has(subjectId)) throw deps.notFound();
    } else {
      const request = await financeDb(tx)
        .selectFrom('finance.payment_request')
        .select('id')
        .where('id', '=', subjectId)
        .executeTakeFirst();
      if (request === undefined) throw deps.notFound();
    }
    return financeDb(tx)
      .selectFrom('finance.reference')
      .select(['id', 'reference', 'updated_at'])
      .where(subjectColumn(subject), '=', subjectId)
      .forUpdate()
      .executeTakeFirst();
  }

  async function getReference(tx: Tx, subject: Subject): Promise<ReferenceAnswer> {
    const found = await referenceOf(tx, subject);
    return {
      reference: found?.reference ?? null,
      updatedAt: iso(found?.updated_at ?? NEVER),
    };
  }

  async function setReference(
    tx: Tx,
    context: Args<unknown>['context'],
    subject: Subject,
    { reference }: ReferenceInput,
  ): Promise<ReferenceAnswer> {
    const input = { params: subject };
    const found = await referenceOf(tx, subject);
    if ((found?.reference ?? null) === reference) return getReference(tx, subject);
    const db = financeDb(tx);
    const record = (entityId: string) =>
      context.audit.record({
        action: 'finance.reference.changed',
        entityId,
        changes: {
          'finance.reference.reference': { before: found?.reference ?? null, after: reference },
        },
        ...(input.params.subject === 'payee' ? { subjectPartyId: input.params.subjectId } : {}),
      });
    let id: string;
    try {
      if (found === undefined) {
        ({ id } = await db
          .insertInto('finance.reference')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            payee_party_id: input.params.subject === 'payee' ? input.params.subjectId : null,
            payment_request_id: input.params.subject === 'payment' ? input.params.subjectId : null,
            reference: reference ?? '',
            updated_by: context.membership.id,
          }))
          .returning('id')
          .executeTakeFirstOrThrow());
      } else if (reference === null) {
        // Audited first, while the row still says whose payee it was.
        await record(found.id);
        await db.deleteFrom('finance.reference').where('id', '=', found.id).execute();
        id = found.id;
      } else {
        await db
          .updateTable('finance.reference')
          .set({ reference, updated_by: context.membership.id })
          .where('id', '=', found.id)
          .execute();
        id = found.id;
      }
    } catch (error) {
      if (isTaken(error)) throw deps.refuse(409, financeRefusals.referenceChanged);
      throw error;
    }
    if (reference !== null) await record(id);
    return getReference(tx, subject);
  }

  async function storedLayout(tx: Tx): Promise<LedgerLayoutAnswer> {
    const row = await financeDb(tx)
      .selectFrom('finance.ledger_layout')
      .select(['columns', 'date_format', 'amount_format', 'header', 'updated_at'])
      .executeTakeFirst();
    return row === undefined
      ? { layout: DEFAULT_LEDGER_LAYOUT, saved: false, updatedAt: null }
      : {
          layout: {
            columns: row.columns as LedgerLayout['columns'],
            dateFormat: row.date_format as LedgerLayout['dateFormat'],
            amountFormat: row.amount_format as LedgerLayout['amountFormat'],
            header: row.header,
          },
          saved: true,
          updatedAt: iso(row.updated_at),
        };
  }

  const getLedgerLayout = ({ tx }: Args<unknown>) => storedLayout(tx);

  async function setLedgerLayout({
    tx,
    context,
    input,
  }: Args<{ body: LedgerLayout }>): Promise<LedgerLayoutAnswer> {
    const columnsOf = ({ columns, dateFormat, amountFormat, header }: LedgerLayout) => ({
      columns,
      date_format: dateFormat,
      amount_format: amountFormat,
      header,
    });
    const before = (await storedLayout(tx)).layout;
    const values = { ...columnsOf(input.body), updated_by: context.membership.id };
    const { id } = await financeDb(tx)
      .insertInto('finance.ledger_layout')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'finance.ledger_layout.changed',
      entityId: id,
      changes: changesBetween('finance.ledger_layout', columnsOf(before), columnsOf(input.body)),
    });
    return storedLayout(tx);
  }

  type References = Awaited<ReturnType<typeof referencesOf>>;

  /** A payment's own reference, for its row of the export, with when it was set. */
  const referenceShown = ({ requests }: References, requestId: string) => {
    const found = requests.get(requestId);
    return {
      paymentReference: found?.reference ?? null,
      paymentReferenceUpdatedAt: iso(found?.updatedAt ?? NEVER),
    };
  };

  /** The references of these payees and payment requests. */
  async function referencesOf(
    tx: Tx,
    payees: readonly string[],
    requests: readonly string[],
  ): Promise<{
    payees: Map<string, string>;
    requests: Map<string, { reference: string; updatedAt: Date }>;
  }> {
    const found = {
      payees: new Map<string, string>(),
      requests: new Map<string, { reference: string; updatedAt: Date }>(),
    };
    if (payees.length === 0 && requests.length === 0) return found;
    const rows = await financeDb(tx)
      .selectFrom('finance.reference')
      .select(['payee_party_id', 'payment_request_id', 'reference', 'updated_at'])
      .where((eb) =>
        eb.or([
          ...(payees.length > 0 ? [eb('payee_party_id', 'in', [...new Set(payees)])] : []),
          ...(requests.length > 0 ? [eb('payment_request_id', 'in', [...new Set(requests)])] : []),
        ]),
      )
      .execute();
    for (const row of rows) {
      if (row.payee_party_id !== null) found.payees.set(row.payee_party_id, row.reference);
      if (row.payment_request_id !== null) {
        found.requests.set(row.payment_request_id, {
          reference: row.reference,
          updatedAt: row.updated_at,
        });
      }
    }
    return found;
  }

  /** The name each payment's run holds for its payee; none for runs made before names were kept. */
  async function heldNames(tx: Tx, requests: readonly string[]): Promise<Map<string, string>> {
    if (requests.length === 0) return new Map();
    const rows = await financeDb(tx)
      .selectFrom('finance.payment_run_item')
      .select(['request_id', 'payee_name'])
      .where('request_id', 'in', [...requests])
      .execute();
    return new Map(
      rows.flatMap((row) => (row.payee_name === null ? [] : [[row.request_id, row.payee_name]])),
    );
  }

  async function payments(tx: Tx, from: string, to: string): Promise<LedgerRow[]> {
    const rows = await financeDb(tx)
      .selectFrom('finance.payment_request')
      .select((eb) => [
        'id',
        'payee_party_id',
        'amount_minor',
        'currency',
        eb.cast<string>('due_on', 'text').as('due_on'),
        eb.cast<string>('paid_on', 'text').as('paid_on'),
        'source_module',
        'source_kind',
        'source_id',
        'status',
        eb.cast<string | null>('returned_on', 'text').as('returned_on'),
      ])
      // A payment the bank sent back went out all the same (#285).
      .where('status', 'in', ['paid', 'returned'])
      // ISO dates compare as text in the same order as dates.
      .where((eb) =>
        eb.or([
          eb.and([
            eb(eb.cast<string>('paid_on', 'text'), '>=', from),
            eb(eb.cast<string>('paid_on', 'text'), '<=', to),
          ]),
          eb.and([
            eb(eb.cast<string>('returned_on', 'text'), '>=', from),
            eb(eb.cast<string>('returned_on', 'text'), '<=', to),
          ]),
        ]),
      )
      .orderBy('paid_on')
      .orderBy('id')
      .limit(MAX_EXPORT_ROWS + 1)
      .execute();
    const [names, held, references, grants] = await Promise.all([
      deps.payeeNames(
        tx,
        rows.map((row) => row.payee_party_id),
      ),
      heldNames(
        tx,
        rows.map((row) => row.id),
      ),
      referencesOf(
        tx,
        rows.map((row) => row.payee_party_id),
        rows.map((row) => row.id),
      ),
      deps.ledger?.grantsOf(
        tx,
        rows.map((row) => ({
          module: row.source_module,
          kind: row.source_kind,
          id: row.source_id,
        })),
      ) ?? Promise.resolve(new Map<string, LedgerGrant>()),
    ]);
    const within = (day: string | null) => day !== null && day >= from && day <= to;
    const paid = rows.flatMap((row): LedgerRow[] => {
      const grant = grants.get(row.source_id);
      const payment: LedgerRow = {
        kind: 'payment',
        dueOn: row.due_on,
        paidOn: row.paid_on,
        amountMinor: Number(row.amount_minor),
        currency: currencyOf(row.currency),
        payeeId: row.payee_party_id,
        // The name the run was approved and paid under, whatever the payee is called now (#1142).
        payeeName: held.get(row.id) ?? names.get(row.payee_party_id) ?? '',
        payeeReference: references.payees.get(row.payee_party_id) ?? null,
        grantId: grant?.grantId ?? null,
        grantReference: grant?.reference ?? null,
        instalmentId: grant === undefined ? null : row.source_id,
        paymentId: row.id,
        ...referenceShown(references, row.id),
        basis: null,
        status: 'paid',
      };
      // Money that came back is a line of its own, on the day it came back, so it can be reversed.
      const back: LedgerRow[] =
        row.status === 'returned' && within(row.returned_on)
          ? [
              {
                ...payment,
                kind: 'returned',
                paidOn: row.returned_on,
                amountMinor: -payment.amountMinor,
                status: 'came_back',
              },
            ]
          : [];
      return [...(within(row.paid_on) ? [payment] : []), ...back];
    });
    const back = (await deps.ledger?.repayments(tx, from, to, MAX_EXPORT_ROWS + 1)) ?? [];
    const [backNames, backReferences] = await Promise.all([
      deps.payeeNames(
        tx,
        back.map((row) => row.payeeId),
      ),
      referencesOf(
        tx,
        back.map((row) => row.payeeId),
        [],
      ),
    ]);
    const repaid = back.map((row): LedgerRow => ({
      kind: 'repayment',
      dueOn: row.receivedOn,
      paidOn: row.receivedOn,
      amountMinor: -row.amountMinor,
      currency: currencyOf(row.currency),
      payeeId: row.payeeId,
      payeeName: backNames.get(row.payeeId) ?? '',
      payeeReference: backReferences.payees.get(row.payeeId) ?? null,
      grantId: row.grantId,
      grantReference: row.reference,
      instalmentId: null,
      paymentId: null,
      paymentReference: row.repaymentReference,
      paymentReferenceUpdatedAt: null,
      basis: null,
      status: 'received',
    }));
    // One list in date order, with a day's payments before what came back that day.
    return [...paid, ...repaid].sort((a, b) =>
      (a.paidOn ?? '') === (b.paidOn ?? '')
        ? Number(a.kind !== 'payment') - Number(b.kind !== 'payment')
        : (a.paidOn ?? '') < (b.paidOn ?? '')
          ? -1
          : 1,
    );
  }

  async function commitments(tx: Tx, from: string, to: string): Promise<LedgerRow[]> {
    const due = (await deps.ledger?.commitments(tx, from, to, MAX_EXPORT_ROWS + 1)) ?? [];
    const requests =
      due.length === 0
        ? []
        : await financeDb(tx)
            .selectFrom('finance.payment_request as r')
            .leftJoin('finance.payment_run_item as i', 'i.request_id', 'r.id')
            .select([
              'r.id',
              'r.source_module',
              'r.source_kind',
              'r.source_id',
              'r.status',
              'i.run_id',
            ])
            // The source's live request: one that came back is paid again by another (#285).
            .where('r.status', 'not in', ['cancelled', 'returned'])
            .where(
              'r.source_id',
              'in',
              due.map((row) => row.source.id),
            )
            .execute();
    const bySource = new Map(
      requests.map((row) => [`${row.source_module}/${row.source_kind}/${row.source_id}`, row]),
    );
    const [names, references] = await Promise.all([
      deps.payeeNames(
        tx,
        due.map((row) => row.payeeId),
      ),
      referencesOf(
        tx,
        due.map((row) => row.payeeId),
        requests.map((row) => row.id),
      ),
    ]);
    const rows: LedgerRow[] = [];
    for (const row of due) {
      const request = bySource.get(`${row.source.module}/${row.source.kind}/${row.source.id}`);
      // Paid in Payments, though the grant still waits to hear: not a commitment.
      if (request?.status === 'paid') continue;
      if (request === undefined && row.over) continue;
      rows.push({
        kind: 'commitment',
        dueOn: row.dueOn,
        paidOn: null,
        amountMinor: row.amountMinor,
        currency: currencyOf(row.currency),
        payeeId: row.payeeId,
        payeeName: names.get(row.payeeId) ?? '',
        payeeReference: references.payees.get(row.payeeId) ?? null,
        grantId: row.grantId,
        grantReference: row.reference,
        instalmentId: row.source.id,
        paymentId: request?.id ?? null,
        ...(request === undefined
          ? { paymentReference: null, paymentReferenceUpdatedAt: null }
          : referenceShown(references, request.id)),
        basis: row.basis,
        status: request === undefined ? 'not_sent' : request.run_id === null ? 'waiting' : 'in_run',
      });
    }
    return rows;
  }

  async function exportLedger({
    tx,
    context,
    input,
  }: Args<{ query: LedgerExportQuery }>): Promise<LedgerExport> {
    const { what, from, to } = input.query;
    const found =
      what === 'payments' ? await payments(tx, from, to) : await commitments(tx, from, to);
    const rows = found.slice(0, MAX_EXPORT_ROWS);
    const { layout } = await storedLayout(tx);
    await context.audit.read({ action: 'finance.ledger.exported', entityId: deps.newId() });
    return {
      filename: `ledger-${what}-${from}-to-${to}.csv`,
      csv: ledgerCsv(rows, layout),
      rows,
      // One sum for each currency, never minor units of two added together (#238).
      totals: totalsByCurrency(rows),
      truncated: found.length > MAX_EXPORT_ROWS,
    };
  }

  type Payee = { params: { partyId: string } };
  type Payment = { params: { requestId: string } };
  const payee = (input: Payee): Subject => ({ subject: 'payee', subjectId: input.params.partyId });
  const payment = (input: Payment): Subject => ({
    subject: 'payment',
    subjectId: input.params.requestId,
  });

  return {
    getPayeeReference: ({ tx, input }: Args<Payee>) => getReference(tx, payee(input)),
    setPayeeReference: ({ tx, context, input }: Args<Payee & { body: ReferenceInput }>) =>
      setReference(tx, context, payee(input), input.body),
    getPaymentReference: ({ tx, input }: Args<Payment>) => getReference(tx, payment(input)),
    setPaymentReference: ({ tx, context, input }: Args<Payment & { body: ReferenceInput }>) =>
      setReference(tx, context, payment(input), input.body),
    getLedgerLayout,
    setLedgerLayout,
    exportLedger,
  };
}
