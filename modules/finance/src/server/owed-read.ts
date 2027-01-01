// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money owed as it stands today. Where each amount stands depends on the
// day, so it is worked out from the dates and receipts on every read and
// never stored (owed-position.ts).

import { funderToday } from '@pixel-scientists/db';
import { currencyOf, holdsWords } from '@pixel-scientists/domain/platform';

import {
  agesOf,
  coverDates,
  dueSoonMinor,
  OWED_PAGE_SIZE,
  owedAges,
  owedPosition,
  readyToChase,
  type ChaseStatus,
  type ChaseWay,
  type OwedAge,
  type OwedDetail,
  type OwedDue,
  type OwedFacts,
  type OwedList,
  type OwedOverview,
  type OwedSettings,
  type OwedShow,
  type OwedSummary,
  type WriteOffStatus,
} from '../contracts/index.ts';
import { approvalSummaries } from './approvals.ts';
import {
  financeDb,
  iso,
  isoOrNull,
  pageOf,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
} from './context.ts';
import { kindOf, readOwedSettings } from './owed-settings.ts';
import { baseOf, monthsBetween, monthStart } from './requests.ts';

/** The source of money owed that came from a grant. */
export const GRANT_SOURCE = { module: 'grants', kind: 'award' } as const;

export type OwedStatus = OwedFacts['status'];

/** Which money owed to read. Left out, all of it. */
export interface OwedFilter {
  readonly id?: string;
  readonly payer?: string | undefined;
  readonly grant?: string | undefined;
  readonly kind?: string | undefined;
  readonly status?: 'open' | 'closed';
}

/** One amount owed, with everything its position is worked out from. */
interface Held {
  readonly row: OwedRow;
  readonly facts: OwedFacts;
  readonly lastChasedOn: string | null;
  readonly writeOffWaiting: boolean;
}

type OwedRow = Awaited<ReturnType<typeof rowsOf>>[number];

function rowsOf(tx: Tx, filter: OwedFilter) {
  let query = financeDb(tx)
    .selectFrom('finance.owed as o')
    .select((eb) => [
      'o.id',
      'o.reference',
      'o.payer_party_id',
      'o.kind_key',
      'o.amount_minor',
      'o.currency',
      eb.cast<string>('o.agreed_on', 'text').as('agreed_on'),
      'o.reason',
      'o.source_module',
      'o.source_kind',
      'o.source_id',
      'o.status',
      'o.close_reason',
      'o.closed_at',
      'o.closed_by',
      'o.created_at',
      'o.created_by',
      'o.updated_at',
    ]);
  const { id, payer, grant, kind, status } = filter;
  if (id !== undefined) query = query.where('o.id', '=', id);
  if (payer !== undefined) query = query.where('o.payer_party_id', '=', payer);
  if (grant !== undefined) {
    query = query
      .where('o.source_module', '=', GRANT_SOURCE.module)
      .where('o.source_kind', '=', GRANT_SOURCE.kind)
      .where('o.source_id', '=', grant);
  }
  if (kind !== undefined) query = query.where('o.kind_key', '=', kind);
  if (status === 'open') query = query.where('o.status', '=', 'open');
  if (status === 'closed') query = query.where('o.status', '!=', 'open');
  return query.execute();
}

/** Every amount owed that matches, each with its dates now, its receipts and when it was last chased. */
async function readHeld(tx: Tx, filter: OwedFilter): Promise<Held[]> {
  const db = financeDb(tx);
  const rows = await rowsOf(tx, filter);
  if (rows.length === 0) return [];
  // One id at most is read by it; a list reads the tenant's, which RLS keeps to it.
  const one = filter.id;
  let dues = db
    .selectFrom('finance.owed_due as d')
    .innerJoin('finance.owed_plan as p', 'p.id', 'd.plan_id')
    .select((eb) => [
      'p.owed_id',
      eb.cast<string>('d.due_on', 'text').as('due_on'),
      'd.amount_minor',
    ])
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('finance.owed_plan as later')
            .select('later.id')
            .whereRef('later.tenant_id', '=', 'p.tenant_id')
            .whereRef('later.owed_id', '=', 'p.owed_id')
            .whereRef('later.version', '>', 'p.version'),
        ),
      ),
    );
  let receipts = db
    .selectFrom('finance.owed_receipt')
    .select((eb) => ['owed_id', eb.fn.sum<string>('amount_minor').as('received')])
    .where('status', '=', 'recorded')
    .groupBy('owed_id');
  let chases = db
    .selectFrom('finance.owed_chase')
    .select((eb) => ['owed_id', eb.cast<string>(eb.fn.max('chased_on'), 'text').as('chased_on')])
    .where('status', 'in', ['noted', 'waiting', 'sent'])
    .groupBy('owed_id');
  let writeOffs = db
    .selectFrom('finance.owed_write_off')
    .select('owed_id')
    .where('status', '=', 'requested');
  if (one !== undefined) {
    dues = dues.where('p.owed_id', '=', one);
    receipts = receipts.where('owed_id', '=', one);
    chases = chases.where('owed_id', '=', one);
    writeOffs = writeOffs.where('owed_id', '=', one);
  }
  const duesOf = Map.groupBy(await dues.execute(), (due) => due.owed_id);
  const received = new Map(
    (await receipts.execute()).map((row) => [row.owed_id, Number(row.received)]),
  );
  const chased = new Map((await chases.execute()).map((row) => [row.owed_id, row.chased_on]));
  const waiting = new Set((await writeOffs.execute()).map((row) => row.owed_id));
  return rows.map((row) => ({
    row,
    facts: {
      amountMinor: Number(row.amount_minor),
      status: row.status as OwedStatus,
      dues: (duesOf.get(row.id) ?? []).map((due): OwedDue => ({
        dueOn: due.due_on,
        amountMinor: Number(due.amount_minor),
      })),
      receivedMinor: received.get(row.id) ?? 0,
    },
    lastChasedOn: chased.get(row.id) ?? null,
    writeOffWaiting: waiting.has(row.id),
  }));
}

function summaryOf(
  held: Held,
  settings: OwedSettings,
  names: ReadonlyMap<string, string>,
  today: string,
  /** The members' names, for who closed one. */
  members: ReadonlyMap<string, string | null>,
): OwedSummary {
  const { row, facts, lastChasedOn, writeOffWaiting } = held;
  const position = owedPosition(facts, today);
  return {
    id: row.id,
    reference: row.reference,
    payer: { id: row.payer_party_id, name: names.get(row.payer_party_id) ?? '' },
    kind: kindOf(settings, row.kind_key),
    amountMinor: facts.amountMinor,
    currency: currencyOf(row.currency),
    agreedOn: row.agreed_on,
    ...position,
    lastChasedOn,
    readyToChase:
      !writeOffWaiting && readyToChase(position, lastChasedOn, settings.chaseDays, today),
    writeOffWaiting,
    closed:
      row.closed_at === null
        ? null
        : {
            at: iso(row.closed_at),
            by: members.get(row.closed_by ?? '') ?? null,
            reason: row.close_reason,
          },
  };
}

const shows: Readonly<Record<OwedShow, (owed: OwedSummary) => boolean>> = {
  open: (owed) => owed.leftMinor > 0,
  chase: (owed) => owed.readyToChase,
  write_off: (owed) => owed.writeOffWaiting,
  late: (owed) => owed.state === 'late',
  due_soon: (owed) => owed.state === 'due_soon',
  settled: (owed) => owed.state === 'settled',
  closed: (owed) => owed.state === 'written_off' || owed.state === 'cancelled',
  all: () => true,
};

/** What is late comes first, the longest late at the top; then what is due soonest; then the rest, newest first. */
function byUrgency(a: OwedSummary, b: OwedSummary): number {
  const day = (owed: OwedSummary) => owed.lateSince ?? owed.nextDueOn;
  const [first, second] = [day(a), day(b)];
  if (first !== null && second !== null && first !== second) return first < second ? -1 : 1;
  if ((first === null) !== (second === null)) return first === null ? 1 : -1;
  if (a.agreedOn !== b.agreedOn) return a.agreedOn > b.agreedOn ? -1 : 1;
  return a.reference < b.reference ? -1 : 1;
}

/** The amounts added up in each currency, in the order the currencies are first met. */
function perCurrency<T extends { readonly currency: OwedSummary['currency'] }>(
  rows: readonly T[],
  amountOf: (row: T) => number,
) {
  const totals = new Map<OwedSummary['currency'], number>();
  for (const row of rows) {
    totals.set(row.currency, (totals.get(row.currency) ?? 0) + amountOf(row));
  }
  return [...totals].map(([currency, amountMinor]) => ({ currency, amountMinor }));
}

/** The number of months of receipts, and of dates still to come, the overview charts. */
const MONTHS_BACK = 11;
const MONTHS_AHEAD = 6;

export function owedReads(deps: FinanceDependencies) {
  async function summaries(tx: Tx, filter: OwedFilter): Promise<OwedSummary[]> {
    const held = await readHeld(tx, filter);
    const settings = await readOwedSettings(tx);
    const names = await deps.payeeNames(
      tx,
      held.map(({ row }) => row.payer_party_id),
    );
    const today = await funderToday(tx);
    const members = await deps.memberNames(
      tx,
      held.flatMap(({ row }) => (row.closed_by === null ? [] : [row.closed_by])),
    );
    return held.map((one) => summaryOf(one, settings, names, today, members));
  }

  async function list(
    tx: Tx,
    query: OwedFilter & { readonly show: OwedShow; readonly q: string; readonly page: number },
  ): Promise<OwedList> {
    const { show, q, page, ...filter } = query;
    const status =
      show === 'all' || show === 'settled' ? undefined : show === 'closed' ? 'closed' : 'open';
    const found = (await summaries(tx, status === undefined ? filter : { ...filter, status }))
      .filter(shows[show])
      .filter((owed) => holdsWords(q, owed.reference, owed.payer.name))
      .toSorted(byUrgency);
    const shown = pageOf(found, page, OWED_PAGE_SIZE);
    return {
      owed: shown.rows,
      total: found.length,
      page: shown.page,
      pageSize: OWED_PAGE_SIZE,
      left: perCurrency(found, (owed) => owed.leftMinor).filter((total) => total.amountMinor > 0),
    };
  }

  async function overview(tx: Tx): Promise<OwedOverview> {
    const { base } = await baseOf(tx);
    const today = await funderToday(tx);
    const held = await readHeld(tx, { status: 'open' });
    const settings = await readOwedSettings(tx);
    const open = held
      .map((one) => ({ one, summary: summaryOf(one, settings, new Map(), today, new Map()) }))
      .filter(({ summary }) => summary.leftMinor > 0);
    const from = monthStart(today, MONTHS_BACK);
    const to = monthStart(today, -MONTHS_AHEAD);
    const receipts = await financeDb(tx)
      .selectFrom('finance.owed_receipt as r')
      .innerJoin('finance.owed as o', 'o.id', 'r.owed_id')
      .select((eb) => [
        eb.fn<string>('to_char', ['r.received_on', eb.val('YYYY-MM')]).as('month'),
        'o.currency',
        eb.fn.sum<string>('r.amount_minor').as('received'),
      ])
      .where('r.status', '=', 'recorded')
      .where((eb) => eb(eb.cast<string>('r.received_on', 'text'), '>=', from))
      .groupBy(['month', 'o.currency'])
      .execute();

    const ages = new Map<OwedAge, { leftMinor: number; owed: Set<string> }>();
    const due = new Map<string, number>();
    for (const { one } of open) {
      if (one.row.currency !== base) continue;
      for (const { age, leftMinor } of agesOf(one.facts, today)) {
        const bucket = ages.get(age) ?? { leftMinor: 0, owed: new Set<string>() };
        bucket.leftMinor += leftMinor;
        bucket.owed.add(one.row.id);
        ages.set(age, bucket);
      }
      for (const { dueOn, amountMinor, coveredMinor } of coverDates(
        one.facts.dues,
        one.facts.receivedMinor,
      )) {
        if (dueOn < today || amountMinor === coveredMinor) continue;
        const month = dueOn.slice(0, 7);
        due.set(month, (due.get(month) ?? 0) + amountMinor - coveredMinor);
      }
    }
    const currencies = [
      base,
      ...new Set(open.map(({ summary }) => summary.currency).filter((code) => code !== base)),
    ];
    const count = (matches: (owed: OwedSummary) => boolean) =>
      open.filter(({ summary }) => matches(summary)).length;
    return {
      currency: base,
      totals: currencies.map((currency) => {
        const own = open.filter(({ summary }) => summary.currency === currency);
        const add = (amountOf: (owed: OwedSummary) => number) =>
          own.reduce((sum, { summary }) => sum + amountOf(summary), 0);
        return {
          currency,
          leftMinor: add((owed) => owed.leftMinor),
          lateMinor: add((owed) => owed.lateMinor),
          dueSoonMinor: own.reduce((sum, { one }) => sum + dueSoonMinor(one.facts, today), 0),
        };
      }),
      received: perCurrency(
        receipts.map((row) => ({
          currency: currencyOf(row.currency),
          receivedMinor: Number(row.received),
        })),
        (row) => row.receivedMinor,
      ),
      counts: {
        open: open.length,
        late: count((owed) => owed.state === 'late'),
        readyToChase: count((owed) => owed.readyToChase),
        writeOffsWaiting: count((owed) => owed.writeOffWaiting),
      },
      ages: (Object.keys(owedAges) as OwedAge[]).map((age) => ({
        age,
        leftMinor: ages.get(age)?.leftMinor ?? 0,
        owed: ages.get(age)?.owed.size ?? 0,
      })),
      months: monthsBetween(from, to).map((month) => ({
        month,
        receivedMinor: Number(
          receipts.find((row) => row.month === month && row.currency === base)?.received ?? 0,
        ),
        dueMinor: due.get(month) ?? 0,
      })),
    };
  }

  async function detail(
    tx: Tx,
    membership: FinanceContext['membership'],
    owedId: string,
  ): Promise<OwedDetail> {
    const [held] = await readHeld(tx, { id: owedId });
    if (held === undefined) throw deps.notFound();
    const { row, facts } = held;
    const db = financeDb(tx);
    const plans = await db
      .selectFrom('finance.owed_plan')
      .select(['id', 'version', 'reason', 'created_at', 'created_by'])
      .where('owed_id', '=', owedId)
      .orderBy('version', 'desc')
      .execute();
    const dues = await db
      .selectFrom('finance.owed_due as d')
      .innerJoin('finance.owed_plan as p', 'p.id', 'd.plan_id')
      .select((eb) => [
        'd.plan_id',
        eb.cast<string>('d.due_on', 'text').as('due_on'),
        'd.amount_minor',
      ])
      .where('p.owed_id', '=', owedId)
      .execute();
    const receipts = await db
      .selectFrom('finance.owed_receipt')
      .select((eb) => [
        'id',
        eb.cast<string>('received_on', 'text').as('received_on'),
        'amount_minor',
        'reference',
        'note',
        'linked_id',
        'status',
        'created_by',
      ])
      .where('owed_id', '=', owedId)
      .orderBy('received_on', 'desc')
      .orderBy('created_at', 'desc')
      .execute();
    const chases = await db
      .selectFrom('finance.owed_chase')
      .select((eb) => [
        'id',
        'way',
        eb.cast<string>('chased_on', 'text').as('chased_on'),
        'person_id',
        'subject',
        'body',
        'status',
        'outcome_code',
        'created_by',
      ])
      .where('owed_id', '=', owedId)
      .orderBy('chased_on', 'desc')
      .orderBy('created_at', 'desc')
      .execute();
    const writeOffs = await db
      .selectFrom('finance.owed_write_off')
      .select([
        'id',
        'amount_minor',
        'reason',
        'status',
        'approval_request_id',
        'created_at',
        'created_by',
        'settled_at',
        'settled_by',
      ])
      .where('owed_id', '=', owedId)
      .orderBy('created_at', 'desc')
      .execute();
    const approvals = await approvalSummaries(
      tx,
      membership,
      'approve_write_off',
      writeOffs.map((writeOff) => writeOff.approval_request_id),
    );
    const settings = await readOwedSettings(tx);
    const names = await deps.payeeNames(tx, [
      row.payer_party_id,
      ...chases.flatMap((chase) => (chase.person_id === null ? [] : [chase.person_id])),
    ]);
    const grant =
      row.source_module === GRANT_SOURCE.module && row.source_id !== null
        ? ((await deps.grants.named(tx, [row.source_id])).get(row.source_id) ?? null)
        : null;
    const members = await deps.memberNames(
      tx,
      [
        row.created_by,
        row.closed_by,
        ...plans.map((plan) => plan.created_by),
        ...receipts.map((receipt) => receipt.created_by),
        ...chases.map((chase) => chase.created_by),
        ...writeOffs.flatMap((writeOff) => [writeOff.created_by, writeOff.settled_by]),
      ].filter((id) => id !== null),
    );
    const by = (id: string | null) => (id === null ? null : (members.get(id) ?? null));
    const duesOf = Map.groupBy(dues, (due) => due.plan_id);
    const record = await db
      .selectFrom('finance.accounts_record as r')
      .innerJoin('finance.accounts_link as l', 'l.id', 'r.link_id')
      .select('r.id')
      .where('r.kind', '=', 'owed')
      .where('r.source_id', '=', owedId)
      .where('l.status', '!=', 'ended')
      .where('r.status', '!=', 'left_out')
      .executeTakeFirst();
    return {
      ...summaryOf(held, settings, names, await funderToday(tx), members),
      reason: row.reason,
      closeReason: row.close_reason,
      closedAt: isoOrNull(row.closed_at),
      closedBy: by(row.closed_by),
      createdAt: iso(row.created_at),
      createdBy: by(row.created_by),
      updatedAt: iso(row.updated_at),
      grant,
      plans: plans.map((plan, index) => ({
        version: plan.version,
        reason: plan.reason,
        agreedAt: iso(plan.created_at),
        by: by(plan.created_by),
        dates: coverDates(
          (duesOf.get(plan.id) ?? []).map((due) => ({
            dueOn: due.due_on,
            amountMinor: Number(due.amount_minor),
          })),
          // Dates that were replaced are shown as they were agreed.
          index === 0 ? facts.receivedMinor : 0,
        ),
      })),
      receipts: receipts.map((receipt) => ({
        id: receipt.id,
        receivedOn: receipt.received_on,
        amountMinor: Number(receipt.amount_minor),
        reference: receipt.reference,
        note: receipt.note,
        voided: receipt.status === 'voided',
        onGrant: receipt.linked_id !== null,
        by: by(receipt.created_by),
      })),
      chases: chases.map((chase) => ({
        id: chase.id,
        way: chase.way as ChaseWay,
        chasedOn: chase.chased_on,
        to: chase.person_id === null ? null : (names.get(chase.person_id) ?? null),
        subject: chase.subject,
        body: chase.body,
        status: chase.status as ChaseStatus,
        outcomeCode: chase.outcome_code,
        by: by(chase.created_by),
      })),
      writeOffs: writeOffs.map((writeOff) => {
        const approval = approvals.get(writeOff.approval_request_id);
        const waiting = writeOff.status === 'requested';
        return {
          id: writeOff.id,
          amountMinor: Number(writeOff.amount_minor),
          reason: writeOff.reason,
          status: writeOff.status as WriteOffStatus,
          approvals: approval?.approvals ?? 0,
          requiredApprovals: approval?.requiredApprovals ?? 0,
          canDecide: waiting && approval?.canDecide === true,
          canWithdraw: waiting && writeOff.created_by === membership.id,
          by: by(writeOff.created_by),
          askedAt: iso(writeOff.created_at),
          settledBy: by(writeOff.settled_by),
          settledAt: isoOrNull(writeOff.settled_at),
        };
      }),
      accountsRecordId: record?.id ?? null,
    };
  }

  return { list, overview, detail };
}

/** Money owed as another tool asks about it, in its own request's transaction. */
export const financeOwed = {
  /** Whether a repayment on a grant was recorded for money owed, and still stands. */
  async holds(tx: Tx, repaymentId: string): Promise<boolean> {
    const row = await financeDb(tx)
      .selectFrom('finance.owed_receipt')
      .select('id')
      .where('linked_id', '=', repaymentId)
      .where('status', '=', 'recorded')
      .executeTakeFirst();
    return row !== undefined;
  },
};
