// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What members owe and what they have paid, entered by hand from the
// organisation's own bank record (ADR 0041). An entry is never changed: a
// refund, or a payment recorded by mistake, is an entry of its own. A
// subscription paid in full, or waived, gives the member the term it was for.

import type {
  Charge,
  ChargeChange,
  ChargeInput,
  ChargeKind,
  ChargePage,
  ChargeQuery,
  ChargeStatus,
  ChargeSummary,
  Done,
  MyCharge,
  PayCharges,
  Payment,
  PaymentInput,
  PaymentKind,
  StatementCheck,
  StatementChecked,
  StatementPayments,
  WriteOff,
} from '../contracts/index.ts';
import { billing, holdCharges, paidTowards, type HeldCharge } from './billing.ts';
import {
  constraintOf,
  currencyOf,
  helpers,
  iso,
  membershipDb,
  PAGE,
  paged,
  pastDay,
  tenant,
  unique,
  type Args,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { payerIndex, shareOut, takeOut, type Owed, type Share } from './matching.ts';
import { aboutCaller } from './own.ts';
import { memberReads } from './rows.ts';
import { inUse, readLists, readRules } from './settings.ts';

/** Who a payment could be from, for a person to choose between. */
const MOST_MATCHES = 5;

/** As much of a statement's words as a payment keeps, to find it by again. */
const referenceOf = (words: string): string => words.trim().slice(0, 100).trim();

const totalOf = (due: readonly Owed[]): number => due.reduce((sum, { left }) => sum + left, 0);

/** What one member paid on one day under one reference, by the amounts it went to. */
interface PaidAlready {
  readonly memberId: string;
  readonly reference: string;
  readonly paidOn: string;
  readonly amounts: number[];
}

export interface OnCharge<P = object> {
  readonly params: { chargeId: string } & P;
}

export function moneyHandlers(deps: MembershipDependencies) {
  const { refuse, field, place, today: todayFor } = helpers(deps);
  const reads = memberReads(deps);
  const bills = billing(deps);

  /** Amounts asked for, each with what has come in towards it. */
  const chargeRows = (tx: Tx) =>
    membershipDb(tx)
      .selectFrom('membership.charge as c')
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom('membership.payment as p')
            .select((paid) =>
              paid.fn.coalesce(paid.fn.sum<string>('p.amount_minor'), paid.val('0')).as('paid'),
            )
            .whereRef('p.charge_id', '=', 'c.id')
            .as('got'),
        (join) => join.onTrue(),
      )
      .select((eb) => [
        'c.id',
        'c.member_id',
        'c.kind',
        'c.words',
        'c.amount_minor',
        'c.currency',
        'c.status',
        'c.grade_id',
        'c.term_id',
        'c.write_off_reason_id',
        'c.created_at',
        'c.created_by',
        'c.updated_at',
        eb.cast<string>('c.due_on', 'text').as('due_on'),
        eb.cast<string | null>('c.settled_on', 'text').as('settled_on'),
        eb.cast<string | null>('c.covers_from', 'text').as('covers_from'),
        eb.cast<string | null>('c.covers_to', 'text').as('covers_to'),
        eb.fn.coalesce('got.paid', eb.val('0')).as('paid'),
      ])
      .$narrowType<{ kind: ChargeKind; status: ChargeStatus }>();

  /**
   * Money towards a term its member left before it began. It waits here until
   * it is refunded, or until they come back and are given the term.
   */
  const paidAhead = (rows: ReturnType<typeof chargeRows>) =>
    rows
      .where('c.kind', '=', 'subscription')
      .where('got.paid', '>', '0')
      .where('c.member_id', 'in', (eb) =>
        eb
          .selectFrom('membership.member as gone')
          .select('gone.id')
          .where('gone.status', 'in', ['left', 'lapsed'])
          .whereRef('c.covers_from', '>', 'gone.ended_on'),
      );

  type ChargeRow = Awaited<ReturnType<ReturnType<typeof chargeRows>['executeTakeFirstOrThrow']>>;

  /** An amount as the member it was asked of reads it. */
  function toMyCharge(row: ChargeRow, today: string): MyCharge {
    const amount = Number(row.amount_minor);
    const paid = Number(row.paid);
    return {
      id: row.id,
      kind: row.kind,
      words: row.words,
      amountMinor: amount,
      paidMinor: paid,
      owedMinor: row.status === 'open' ? Math.max(0, amount - paid) : 0,
      currency: row.currency,
      dueOn: row.due_on,
      overdue: row.status === 'open' && row.due_on < today,
      status: row.status,
      settledOn: row.settled_on,
      coversFrom: row.covers_from,
      coversTo: row.covers_to,
    };
  }

  async function summaries(
    tx: Tx,
    rows: readonly ChargeRow[],
    today: string,
  ): Promise<ChargeSummary[]> {
    const members = await reads.labels(
      tx,
      rows.map((row) => row.member_id),
    );
    return rows.map((row) => ({
      ...toMyCharge(row, today),
      member: members.get(row.member_id) ?? reads.unknown(row.member_id),
    }));
  }

  async function paymentsOf(tx: Tx, chargeId: string): Promise<Payment[]> {
    const rows = await membershipDb(tx)
      .selectFrom('membership.payment as p')
      .leftJoin('membership.payment as back', 'back.corrects_id', 'p.id')
      .select((eb) => [
        'p.id',
        'p.kind',
        'p.amount_minor',
        'p.method_id',
        'p.reference',
        'p.created_by',
        'p.created_at',
        'back.id as back_id',
        eb.cast<string>('p.paid_on', 'text').as('paid_on'),
      ])
      .where('p.charge_id', '=', chargeId)
      .orderBy('p.created_at', 'desc')
      .orderBy('p.id')
      .execute();
    const names = await deps.memberNames(
      tx,
      rows.map((row) => row.created_by),
    );
    const lists = await readLists(tx);
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind as PaymentKind,
      amountMinor: Number(row.amount_minor),
      paidOn: row.paid_on,
      method: lists.find((item) => item.id === row.method_id)?.name ?? null,
      reference: row.reference,
      takenBack: row.back_id !== null,
      recordedBy: names.get(row.created_by) ?? null,
      recordedAt: iso(row.created_at),
    }));
  }

  async function toCharge(tx: Tx, chargeId: string): Promise<Charge> {
    const row = await chargeRows(tx).where('c.id', '=', chargeId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const [summary] = await summaries(tx, [row], await todayFor(tx));
    if (summary === undefined) throw deps.notFound();
    const grade =
      row.grade_id === null
        ? undefined
        : await membershipDb(tx)
            .selectFrom('membership.grade')
            .select(['id', 'name'])
            .where('id', '=', row.grade_id)
            .executeTakeFirst();
    const lists = await readLists(tx);
    return {
      ...summary,
      grade: grade ?? null,
      writeOffReason: lists.find((item) => item.id === row.write_off_reason_id)?.name ?? null,
      madeTerm: row.term_id !== null,
      payments: await paymentsOf(tx, chargeId),
      askedAt: iso(row.created_at),
      askedBy:
        row.created_by === null
          ? null
          : ((await deps.memberNames(tx, [row.created_by])).get(row.created_by) ?? null),
      updatedAt: iso(row.updated_at),
    };
  }

  async function searchMembershipCharges({
    tx,
    input,
  }: Args<{ body: ChargeQuery }>): Promise<ChargePage> {
    const { words, member, status, kind, cursor } = input.body;
    const after = place(cursor);
    const today = await todayFor(tx);
    let query = chargeRows(tx);
    if (words !== undefined && words !== '') {
      const matching = [...(await deps.partiesMatching(tx, words))];
      query = query.where('c.member_id', 'in', (eb) =>
        eb
          .selectFrom('membership.member as m')
          .select('m.id')
          .where((or) =>
            or.or([
              or('m.number', '=', words),
              ...(matching.length === 0
                ? []
                : [or('m.person_id', 'in', matching), or('m.organisation_id', 'in', matching)]),
            ]),
          ),
      );
    }
    if (member !== undefined) query = query.where('c.member_id', '=', member);
    if (kind !== undefined) query = query.where('c.kind', '=', kind);
    if (status === 'overdue') {
      query = query.where('c.status', '=', 'open').where('c.due_on', '<', today);
    } else if (status === 'ahead') query = paidAhead(query);
    else if (status !== undefined) query = query.where('c.status', '=', status);
    // What is still to come reads longest due first, and everything else newest first.
    const order = status === 'open' || status === 'overdue' ? 'oldest' : 'newest';
    const totals = await query
      .clearSelect()
      .select((eb) => {
        const left = eb.fn<string>('greatest', [
          eb('c.amount_minor', '-', eb.fn.coalesce('got.paid', eb.val('0'))),
          eb.val(0),
        ]);
        const owed = eb.fn.sum<string | null>(left).filterWhere('c.status', '=', 'open');
        return [
          eb.fn.countAll<string>().as('total'),
          owed.as('owed'),
          owed.filterWhere('c.due_on', '<', today).as('overdue'),
        ];
      })
      .executeTakeFirstOrThrow();
    const rows = await (
      after === null ? query : query.where((eb) => pastDay(eb, 'c.due_on', 'c.id', after, order))
    )
      .orderBy('c.due_on', order === 'oldest' ? 'asc' : 'desc')
      .orderBy('c.id')
      .limit(PAGE + 1)
      .execute();
    const { items, nextCursor } = paged(rows, (row) => ({ at: row.due_on, id: row.id }));
    return {
      items: await summaries(tx, items, today),
      total: Number(totals.total),
      nextCursor,
      currency: (await readRules(tx))?.currency ?? (await currencyOf(tx)),
      owedMinor: Number(totals.owed ?? 0),
      overdueMinor: Number(totals.overdue ?? 0),
    };
  }

  async function addMembershipCharges({
    tx,
    context,
    input,
  }: Args<{ body: ChargeInput }>): Promise<Done> {
    const { memberIds, words, amountMinor, dueOn } = input.body;
    const { currency } = await bills.rulesNow(tx);
    const members = await reads.holdAll(tx, memberIds);
    if (members.length !== unique(memberIds).length) throw deps.notFound();
    for (const member of members) {
      await bills.ask(tx, context, {
        memberId: member.id,
        kind: 'other',
        words,
        amount: amountMinor,
        dueOn,
        currency,
      });
      await bills.tell(tx, context, member, 'charge');
    }
    return { done: members.length, skipped: 0 };
  }

  /**
   * Amounts held for a change, with the members they are for: always the
   * members first, as every other change to a membership does, so two
   * requests cannot wait on each other. Refused where one is the caller's own.
   */
  async function hold(
    tx: Tx,
    context: MembershipContext,
    chargeIds: readonly string[],
  ): Promise<HeldCharge[]> {
    const members = await membershipDb(tx)
      .selectFrom('membership.charge')
      .select('member_id')
      .distinct()
      .where('id', 'in', unique(chargeIds))
      .execute();
    if (members.length === 0) return [];
    const held = await reads.holdAll(
      tx,
      members.map((row) => row.member_id),
    );
    if ((await aboutCaller(deps)(tx, context, held)).size > 0) throw refuse('ownRecord');
    return holdCharges(tx, chargeIds);
  }

  async function holdOne(
    tx: Tx,
    context: MembershipContext,
    chargeId: string,
  ): Promise<HeldCharge & { paid: number }> {
    const [charge] = await hold(tx, context, [chargeId]);
    if (charge === undefined) throw deps.notFound();
    return { ...charge, paid: (await paidTowards(tx, [chargeId])).get(chargeId) ?? 0 };
  }

  /** Checks the day and the method of an entry before anything is written. */
  async function checkPaid(
    tx: Tx,
    { paidOn, methodId }: Pick<PaymentInput, 'paidOn' | 'methodId'>,
  ): Promise<void> {
    if (paidOn > (await todayFor(tx))) throw field('paidOn', 'paidAhead');
    await checkMethod(tx, methodId);
  }

  async function checkMethod(tx: Tx, methodId: string | null): Promise<void> {
    if (
      methodId !== null &&
      !inUse(await readLists(tx), 'payment_method').some((method) => method.id === methodId)
    ) {
      throw field('methodId', 'itemGone');
    }
  }

  async function enter(
    tx: Tx,
    context: MembershipContext,
    chargeId: string,
    entry: {
      readonly kind: PaymentKind;
      readonly amount: number;
      readonly paidOn: string;
      readonly methodId: string | null;
      readonly reference: string;
      readonly correctsId?: string;
    },
  ): Promise<void> {
    const actions = {
      payment: 'membership.payment.recorded',
      refund: 'membership.payment.refunded',
      correction: 'membership.payment.corrected',
    } as const;
    await membershipDb(tx)
      .insertInto('membership.payment')
      .values((eb) => ({
        tenant_id: tenant(eb),
        charge_id: chargeId,
        kind: entry.kind,
        amount_minor: entry.amount,
        paid_on: entry.paidOn,
        method_id: entry.methodId,
        reference: entry.reference,
        ...(entry.correctsId === undefined ? {} : { corrects_id: entry.correctsId }),
        created_by: context.membership.id,
      }))
      .execute();
    await context.audit.record({
      action: actions[entry.kind],
      entityId: chargeId,
      changes: { 'membership.payment.amount_minor': { before: null, after: entry.amount } },
    });
  }

  /** Changes what became of an amount. */
  async function setStatus(
    tx: Tx,
    context: MembershipContext,
    charge: HeldCharge,
    status: ChargeStatus,
    settledOn: string | null,
    reasonId: string | null = null,
  ): Promise<void> {
    const actions = {
      open: 'membership.charge.reopened',
      paid: 'membership.charge.paid',
      written_off: 'membership.charge.written_off',
      cancelled: 'membership.charge.cancelled',
    } as const;
    await membershipDb(tx)
      .updateTable('membership.charge')
      .set({
        status,
        settled_on: settledOn,
        write_off_reason_id: reasonId,
        updated_by: context.membership.id,
      })
      .where('id', '=', charge.id)
      .execute();
    await context.audit.record({
      action: actions[status],
      entityId: charge.id,
      changes: { 'membership.charge.status': { before: charge.status, after: status } },
    });
  }

  /** Marks an amount as paid, and gives the member the term it was for. */
  async function settle(
    tx: Tx,
    context: MembershipContext,
    charge: HeldCharge,
    paidOn: string,
  ): Promise<void> {
    await setStatus(tx, context, charge, 'paid', paidOn);
    await bills.giveTerm(tx, context, charge, await reads.hold(tx, charge.member_id), paidOn);
  }

  async function payMembershipCharges({
    tx,
    context,
    input,
  }: Args<{ body: PayCharges }>): Promise<Done> {
    const { chargeIds, ...how } = input.body;
    await checkPaid(tx, how);
    const charges = await hold(tx, context, chargeIds);
    const paid = await paidTowards(tx, chargeIds);
    let done = 0;
    for (const charge of charges) {
      if (charge.status !== 'open') continue;
      const left = charge.amount - (paid.get(charge.id) ?? 0);
      if (left > 0) await enter(tx, context, charge.id, { ...how, kind: 'payment', amount: left });
      await settle(tx, context, charge, how.paidOn);
      done += 1;
    }
    return { done, skipped: unique(chargeIds).length - done };
  }

  async function writeOffMembershipCharges({
    tx,
    context,
    input,
  }: Args<{ body: WriteOff }>): Promise<Done> {
    const { chargeIds, reasonId, countsAsPaid } = input.body;
    if (!inUse(await readLists(tx), 'write_off_reason').some((reason) => reason.id === reasonId)) {
      throw field('reasonId', 'itemGone');
    }
    const today = await todayFor(tx);
    let done = 0;
    for (const charge of await hold(tx, context, chargeIds)) {
      if (charge.status !== 'open') continue;
      await setStatus(tx, context, charge, 'written_off', today, reasonId);
      if (countsAsPaid) {
        await bills.giveTerm(tx, context, charge, await reads.hold(tx, charge.member_id), today);
      }
      done += 1;
    }
    return { done, skipped: unique(chargeIds).length - done };
  }

  const getMembershipCharge = ({ tx, input }: Args<OnCharge>): Promise<Charge> =>
    toCharge(tx, input.params.chargeId);

  async function changeMembershipCharge({
    tx,
    context,
    input,
  }: Args<OnCharge & { body: ChargeChange }>): Promise<Charge> {
    const { words, amountMinor, dueOn } = input.body;
    const charge = await holdOne(tx, context, input.params.chargeId);
    if (charge.status !== 'open') throw refuse('settled');
    if (amountMinor < charge.paid) throw field('amountMinor', 'tooLittle');
    await membershipDb(tx)
      .updateTable('membership.charge')
      .set({
        words,
        amount_minor: amountMinor,
        due_on: dueOn,
        updated_by: context.membership.id,
      })
      .where('id', '=', charge.id)
      .execute();
    await context.audit.record({
      action: 'membership.charge.changed',
      entityId: charge.id,
      changes: {
        ...(amountMinor === charge.amount
          ? {}
          : { 'membership.charge.amount_minor': { before: charge.amount, after: amountMinor } }),
        ...(dueOn === charge.due_on
          ? {}
          : { 'membership.charge.due_on': { before: charge.due_on, after: dueOn } }),
        ...(words === charge.words ? {} : { 'membership.charge.words': {} }),
      },
      ...(words === charge.words ? {} : { earlier: { 'membership.charge.words': charge.words } }),
    });
    // Brought down to what they have paid already, so nothing is left to pay.
    if (amountMinor === charge.paid) await settle(tx, context, charge, await todayFor(tx));
    return toCharge(tx, charge.id);
  }

  async function cancelMembershipCharge({ tx, context, input }: Args<OnCharge>): Promise<Charge> {
    const charge = await holdOne(tx, context, input.params.chargeId);
    if (charge.status !== 'open') throw refuse('settled');
    if (charge.paid > 0) throw refuse('paidPart');
    await setStatus(tx, context, charge, 'cancelled', await todayFor(tx));
    return toCharge(tx, charge.id);
  }

  /** What each of these members, or everyone, has still to pay, the longest due first. */
  async function owedNow(
    tx: Tx,
    memberIds?: readonly string[],
  ): Promise<ReadonlyMap<string, readonly (ChargeRow & Owed)[]>> {
    if (memberIds?.length === 0) return new Map();
    let query = chargeRows(tx).where('c.status', '=', 'open');
    if (memberIds !== undefined) query = query.where('c.member_id', 'in', unique(memberIds));
    const owed = new Map<string, (ChargeRow & Owed)[]>();
    for (const row of await query.orderBy('c.due_on').orderBy('c.id').execute()) {
      const left = Number(row.amount_minor) - Number(row.paid);
      if (left <= 0) continue;
      owed.set(row.member_id, [...(owed.get(row.member_id) ?? []), { ...row, left }]);
    }
    return owed;
  }

  /** What is still to pay once these shares have gone towards it. */
  const less = <T extends Owed>(due: readonly T[], shares: readonly Share[]): T[] =>
    due.flatMap((row) => {
      const left = row.left - (shares.find(({ id }) => id === row.id)?.amount ?? 0);
      return left > 0 ? [{ ...row, left }] : [];
    });

  /**
   * Payments on these days, which a statement may be showing again. One
   * payment can have gone towards several amounts, and somebody can pay twice
   * in a day, so each member's are kept as the amounts they went to.
   */
  async function paidAlready(tx: Tx, rows: StatementCheck['rows']) {
    const entries = await membershipDb(tx)
      .selectFrom('membership.payment as p')
      .innerJoin('membership.charge as c', 'c.id', 'p.charge_id')
      .leftJoin('membership.payment as back', 'back.corrects_id', 'p.id')
      .select((eb) => [
        'c.member_id',
        'p.reference',
        eb.cast<string>('p.paid_on', 'text').as('paid_on'),
        'p.amount_minor',
      ])
      .where('p.kind', '=', 'payment')
      .where('back.id', 'is', null)
      .where((eb) =>
        eb(eb.cast<string>('p.paid_on', 'text'), 'in', unique(rows.map(({ paidOn }) => paidOn))),
      )
      .execute();
    const each = new Map<string, PaidAlready>();
    for (const {
      member_id: memberId,
      reference,
      paid_on: paidOn,
      amount_minor: amount,
    } of entries) {
      const key = JSON.stringify([memberId, reference, paidOn]);
      const one = each.get(key) ?? { memberId, reference, paidOn, amounts: [] };
      one.amounts.push(Number(amount));
      each.set(key, one);
    }
    return [...each.values()];
  }

  async function checkStatement({
    tx,
    input,
  }: Args<{ body: StatementCheck }>): Promise<StatementChecked> {
    await bills.rulesNow(tx);
    const { rows } = input.body;
    const owed = new Map(await owedNow(tx));
    const earlier = await paidAlready(tx, rows);
    const members = await reads.labels(tx, [
      ...owed.keys(),
      ...earlier.map(({ memberId }) => memberId),
    ]);
    const likenesses = payerIndex(
      [...members.values()].map(({ id, party, number }) => ({
        id,
        kind: party.kind,
        name: party.name,
        number,
      })),
    );
    return {
      rows: rows.map(({ paidOn, amountMinor, words }) => {
        const likely = likenesses(words);
        // Each payment recorded answers for one line of the statement, and no more.
        const again = earlier.find(
          (payment) =>
            payment.paidOn === paidOn &&
            ((payment.reference !== '' && payment.reference === referenceOf(words)) ||
              likely.some(({ id, weak }) => !weak && id === payment.memberId)) &&
            takeOut(payment.amounts, amountMinor),
        );
        const matches = likely
          .flatMap(({ id, by, weak }) => {
            const member = members.get(id);
            const due = owed.get(id) ?? [];
            const shares = shareOut(due, amountMinor);
            const whole =
              shares?.every(
                (share) => due.find((row) => row.id === share.id)?.left === share.amount,
              ) ?? false;
            // Someone who owes nothing has nothing to pay, and a short number alone proves little.
            if (member === undefined || due.length === 0 || (weak && !whole)) return [];
            return [{ member, by, due, shares, whole }];
          })
          .toSorted((a, b) => Number(b.whole) - Number(a.whole))
          .slice(0, MOST_MATCHES);
        const [first, second] = matches;
        const clear =
          again === undefined && (second === undefined || (first?.whole === true && !second.whole));
        const shares = clear ? (first?.shares ?? null) : null;
        const suggested = shares === null ? undefined : first;
        // The next payment on the statement finds what this one leaves.
        if (suggested !== undefined) {
          owed.set(suggested.member.id, less(suggested.due, shares ?? []));
        }
        return {
          recorded: again === undefined ? null : (members.get(again.memberId) ?? null),
          suggested: suggested?.member.id ?? null,
          matches: matches.map(({ member, by, due, shares }) => ({
            member,
            by,
            owedMinor: totalOf(due),
            pays: (shares ?? []).flatMap(({ id, amount }) => {
              const row = due.find((each) => each.id === id);
              return row === undefined
                ? []
                : [
                    {
                      chargeId: id,
                      kind: row.kind,
                      words: row.words,
                      amountMinor: amount,
                      leftMinor: row.left - amount,
                    },
                  ];
            }),
          })),
        };
      }),
    };
  }

  /** Records each payment towards what its member owes, or none of them. */
  async function recordStatement({
    tx,
    context,
    input,
  }: Args<{ body: StatementPayments }>): Promise<Done> {
    const { methodId, rows } = input.body;
    await checkMethod(tx, methodId);
    const today = await todayFor(tx);
    const late = rows.findIndex(({ paidOn }) => paidOn > today);
    if (late !== -1) throw field(`rows.${String(late)}.paidOn`, 'paidAhead');
    const memberIds = unique(rows.map(({ memberId }) => memberId));
    const members = await reads.holdAll(tx, memberIds);
    if (members.length !== memberIds.length) throw deps.notFound();
    const own = await aboutCaller(deps)(tx, context, members);
    const mine = rows.findIndex(({ memberId }) => own.has(memberId));
    if (mine !== -1) throw field(`rows.${String(mine)}.memberId`, 'ownRecord');
    const open = [...(await owedNow(tx, memberIds)).values()].flat();
    const held = new Map(
      (
        await holdCharges(
          tx,
          open.map(({ id }) => id),
        )
      ).map((charge) => [charge.id, charge]),
    );
    // Read again now that nobody else can record a payment towards any of it.
    const owed = new Map(await owedNow(tx, memberIds));
    const before = new Map([...owed].map(([id, due]) => [id, totalOf(due)]));
    for (const [index, row] of rows.entries()) {
      const { memberId, paidOn, amountMinor, reference, owedMinor } = row;
      if ((before.get(memberId) ?? 0) !== owedMinor) {
        throw field(`rows.${String(index)}.memberId`, 'owedChanged');
      }
      const due = owed.get(memberId) ?? [];
      const shares = shareOut(due, amountMinor);
      if (shares === null) throw field(`rows.${String(index)}.amountMinor`, 'tooMuch');
      for (const { id, amount } of shares) {
        const charge = held.get(id);
        if (charge === undefined) throw deps.notFound();
        await enter(tx, context, id, { kind: 'payment', amount, paidOn, methodId, reference });
        if (due.some((row) => row.id === id && row.left === amount)) {
          await settle(tx, context, charge, paidOn);
        }
      }
      owed.set(memberId, less(due, shares));
    }
    return { done: rows.length, skipped: 0 };
  }

  async function recordMembershipPayment({
    tx,
    context,
    input,
  }: Args<OnCharge & { body: PaymentInput }>): Promise<Charge> {
    const { amountMinor, ...how } = input.body;
    await checkPaid(tx, how);
    const charge = await holdOne(tx, context, input.params.chargeId);
    if (charge.status !== 'open') throw refuse('settled');
    const left = charge.amount - charge.paid;
    if (amountMinor > left) throw field('amountMinor', 'tooMuch');
    await enter(tx, context, charge.id, { ...how, kind: 'payment', amount: amountMinor });
    if (amountMinor === left) await settle(tx, context, charge, how.paidOn);
    return toCharge(tx, charge.id);
  }

  async function refundMembershipCharge({
    tx,
    context,
    input,
  }: Args<OnCharge & { body: PaymentInput }>): Promise<Charge> {
    const { amountMinor, ...how } = input.body;
    await checkPaid(tx, how);
    const charge = await holdOne(tx, context, input.params.chargeId);
    if (amountMinor > charge.paid) throw field('amountMinor', 'refundTooMuch');
    await enter(tx, context, charge.id, { ...how, kind: 'refund', amount: -amountMinor });
    // Paid and then given back in full asks for nothing more. Part of it back leaves it settled.
    if (charge.status === 'paid' && amountMinor === charge.paid) {
      await setStatus(tx, context, charge, 'cancelled', how.paidOn);
    }
    return toCharge(tx, charge.id);
  }

  async function takeBackMembershipPayment({
    tx,
    context,
    input,
  }: Args<OnCharge<{ paymentId: string }>>): Promise<Charge> {
    const { chargeId, paymentId } = input.params;
    const charge = await holdOne(tx, context, chargeId);
    const entries = await paymentsOf(tx, chargeId);
    const entry = entries.find((payment) => payment.id === paymentId);
    if (entry === undefined || entry.kind === 'correction') throw deps.notFound();
    if (entry.takenBack) throw refuse('correctedAlready');
    const paid = charge.paid - entry.amountMinor;
    if (paid < 0) throw refuse('refundedSince');
    const today = await todayFor(tx);
    await enter(tx, context, chargeId, {
      kind: 'correction',
      amount: -entry.amountMinor,
      paidOn: today,
      methodId: null,
      reference: '',
      correctsId: paymentId,
    });
    try {
      if (entry.kind === 'payment' && charge.status === 'paid') {
        // The member keeps any term it made: staff end a membership, not an entry put right.
        await setStatus(tx, context, charge, 'open', null);
      } else if (entry.kind === 'refund' && charge.status === 'cancelled' && paid > 0) {
        // It is paid again only if all of it had come in. One paid in part is owed again.
        const came = entries
          .filter(({ kind, takenBack }) => kind === 'payment' && !takenBack)
          .reduce((sum, { amountMinor }) => sum + amountMinor, 0);
        await (came >= charge.amount
          ? setStatus(tx, context, charge, 'paid', today)
          : setStatus(tx, context, charge, 'open', null));
      } else if (entry.kind === 'refund' && charge.status === 'open' && paid >= charge.amount) {
        // What came in since the refund makes it paid after all.
        await settle(tx, context, charge, today);
      }
    } catch (error) {
      // The same term has been asked for again since the refund.
      if (constraintOf(error) === 'charge_one_a_term') throw refuse('settled');
      throw error;
    }
    return toCharge(tx, chargeId);
  }

  return {
    handlers: {
      searchMembershipCharges,
      addMembershipCharges,
      payMembershipCharges,
      writeOffMembershipCharges,
      getMembershipCharge,
      changeMembershipCharge,
      cancelMembershipCharge,
      recordMembershipPayment,
      checkStatement,
      recordStatement,
      refundMembershipCharge,
      takeBackMembershipPayment,
    },
    chargeRows,
    toMyCharge,
  };
}
