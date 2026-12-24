// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What every change to a membership shares: asking for money, starting a
// term, settling an amount, accepting someone, and telling them there is
// news. A term starts when its subscription is paid, or as soon as someone
// is accepted where the organisation gives them time to pay. Fairfold only
// ever does the sums: a person accepts, records a payment and ends a
// membership.

import { addDays } from '@pixel-scientists/domain/platform';

import type { ChargeKind } from '../contracts/index.ts';
import {
  constraintOf,
  helpers,
  membershipDb,
  tenant,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { latestOf, partyIdOf, type MemberRow } from './rows.ts';
import { gradesById, readRules, type GradeRow, type RulesRow } from './settings.ts';
import { nextPrice, nextTermOf, priceOf, termFrom, type Span } from './terms.ts';

export type NoticeKind = 'application' | 'charge' | 'ended' | 'event' | 'development';

/** What an amount asked for is called where the member reads it. */
export const chargeWords = {
  joining: (grade: string): string => `Joining fee, ${grade}`,
  subscription: (grade: string): string => `${grade} subscription`,
  // Cut after a space, the words would end in one, which the database refuses.
  event: (title: string): string => `A place at ${title}`.slice(0, 200).trimEnd(),
} as const;

/**
 * The day a term starts for someone accepted today. Leaving ends a term on the
 * day it happens, so someone who comes back the same day has a term today
 * already, and a new one starts tomorrow.
 */
export const firstDay = (member: MemberRow, today: string): string =>
  member.joined_on !== null && latestOf(member).endsOn === today ? addDays(today, 1) : today;

/** What accepting someone into a grade asks them for, in a term from `startsOn`. */
export function firstCosts(
  grade: GradeRow,
  rules: RulesRow,
  startsOn: string,
  isNew: boolean,
): { joining: number; subscription: number; span: Span } {
  const span = termFrom(startsOn, grade.months, rules);
  return {
    joining: isNew ? grade.joiningMinor : 0,
    subscription: priceOf(grade, span, rules),
    span,
  };
}

const chargeColumns = [
  'id',
  'member_id',
  'kind',
  'amount_minor',
  'status',
  'grade_id',
  'term_id',
] as const;

/** An amount held until the request ends. */
export async function holdCharges(tx: Tx, ids: readonly string[]) {
  if (ids.length === 0) return [];
  const rows = await membershipDb(tx)
    .selectFrom('membership.charge')
    .select((eb) => [
      ...chargeColumns,
      eb.cast<string | null>('covers_from', 'text').as('covers_from'),
      eb.cast<string | null>('covers_to', 'text').as('covers_to'),
    ])
    .where('id', 'in', [...new Set(ids)])
    .orderBy('id')
    .forUpdate()
    .execute();
  return rows.map((row) => ({ ...row, amount: Number(row.amount_minor) }));
}

export type HeldCharge = Awaited<ReturnType<typeof holdCharges>>[number];

/** What has been paid towards each amount, refunds and corrections taken off. */
export async function paidTowards(
  tx: Tx,
  chargeIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (chargeIds.length === 0) return new Map();
  const rows = await membershipDb(tx)
    .selectFrom('membership.payment')
    .select((eb) => ['charge_id', eb.fn.sum<string>('amount_minor').as('paid')])
    .where('charge_id', 'in', [...new Set(chargeIds)])
    .groupBy('charge_id')
    .execute();
  return new Map(rows.map((row) => [row.charge_id, Number(row.paid)]));
}

/** Who is written to about a membership: the person themselves, or an organisation's own contacts. */
export async function recipientsOf(
  tx: Tx,
  member: Pick<MemberRow, 'id' | 'person_id' | 'organisation_id'>,
  isContact: MembershipDependencies['isContact'],
): Promise<string[]> {
  const { kind, id } = partyIdOf(member);
  if (kind === 'person') return [id];
  const contacts = await membershipDb(tx)
    .selectFrom('membership.contact')
    .select('person_id')
    .where('member_id', '=', member.id)
    .orderBy('created_at')
    .execute();
  const current: string[] = [];
  for (const { person_id: personId } of contacts) {
    if (await isContact(tx, personId, id)) current.push(personId);
  }
  return current;
}

export function billing(deps: MembershipDependencies) {
  const { refuse, today: todayFor } = helpers(deps);

  /** The organisation's rules, or the refusal someone gets before membership is set up. */
  async function rulesNow(tx: Tx): Promise<RulesRow> {
    const rules = await readRules(tx);
    if (rules === null) throw refuse('notSetUp');
    return rules;
  }

  /**
   * Emails whoever holds or looks after a membership that there is news, and
   * nothing of what it is. Only someone the shared record still says is a
   * contact is written to about an organisation's.
   */
  async function tell(
    tx: Tx,
    context: MembershipContext,
    member: Pick<MemberRow, 'id' | 'person_id' | 'organisation_id'>,
    kind: NoticeKind,
  ): Promise<void> {
    if ((await readRules(tx))?.emails_members !== true) return;
    const self = await deps.personFor(tx, context.session.userId);
    for (const personId of await recipientsOf(tx, member, deps.isContact)) {
      // Whoever did this knows already.
      if (personId === self) continue;
      const { id } = await membershipDb(tx)
        .insertInto('membership.notice')
        .values((eb) => ({
          tenant_id: tenant(eb),
          member_id: member.id,
          person_id: personId,
          kind,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await deps.queueNotice(tx, id, {
        requestId: context.requestId,
        membershipId: context.membership.id,
      });
    }
  }

  async function startTerm(
    tx: Tx,
    context: MembershipContext,
    memberId: string,
    gradeId: string,
    span: Span,
  ): Promise<string> {
    const by = context.membership.id;
    const { id } = await membershipDb(tx)
      .insertInto('membership.term')
      .values((eb) => ({
        tenant_id: tenant(eb),
        member_id: memberId,
        grade_id: gradeId,
        starts_on: span.startsOn,
        ends_on: span.endsOn,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'membership.term.started',
      entityId: id,
      changes: {
        'membership.term.starts_on': { before: null, after: span.startsOn },
        'membership.term.ends_on': { before: null, after: span.endsOn },
      },
    });
    return id;
  }

  async function ask(
    tx: Tx,
    context: MembershipContext,
    input: {
      readonly memberId: string;
      readonly kind: ChargeKind;
      readonly words: string;
      readonly amount: number;
      readonly dueOn: string;
      readonly currency: string;
      /** The term a subscription pays for, and its row where it has started already. */
      readonly covers?: {
        readonly gradeId: string;
        readonly span: Span;
        readonly termId: string | null;
      };
    },
  ): Promise<string> {
    const by = context.membership.id;
    const { covers } = input;
    const { id } = await membershipDb(tx)
      .insertInto('membership.charge')
      .values((eb) => ({
        tenant_id: tenant(eb),
        member_id: input.memberId,
        kind: input.kind,
        words: input.words,
        amount_minor: input.amount,
        currency: input.currency,
        due_on: input.dueOn,
        ...(covers === undefined
          ? {}
          : {
              grade_id: covers.gradeId,
              covers_from: covers.span.startsOn,
              covers_to: covers.span.endsOn,
              term_id: covers.termId,
            }),
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'membership.charge.asked',
      entityId: id,
      changes: { 'membership.charge.amount_minor': { before: null, after: input.amount } },
    });
    return id;
  }

  /**
   * The next number, unless someone already has it: an organisation may
   * bring in members with numbers of their own.
   */
  async function takeNumber(tx: Tx): Promise<string> {
    const db = membershipDb(tx);
    for (;;) {
      const row = await db
        .updateTable('membership.setting')
        .set((eb) => ({ next_number: eb('next_number', '+', '1') }))
        .returning(['number_prefix', 'next_number'])
        .executeTakeFirst();
      if (row === undefined) throw refuse('notSetUp');
      const number = `${row.number_prefix}${String(Number(row.next_number) - 1)}`;
      const held = await db
        .selectFrom('membership.member')
        .select('id')
        .where('number', '=', number)
        .executeTakeFirst();
      if (held === undefined) return number;
    }
  }

  /** Asks for a member's next term, or starts it at once where it costs nothing. */
  async function nextTerm(
    tx: Tx,
    context: MembershipContext,
    member: MemberRow,
    grade: GradeRow,
    rules: RulesRow,
  ): Promise<void> {
    const today = await todayFor(tx);
    const { span, priceMinor } = nextTermOf(grade, latestOf(member), today, rules);
    if (priceMinor === 0) {
      await startTerm(tx, context, member.id, grade.id, span);
      return;
    }
    const soonest = addDays(today, rules.pay_days);
    await ask(tx, context, {
      memberId: member.id,
      kind: 'subscription',
      words: chargeWords.subscription(grade.name),
      amount: priceMinor,
      // A renewal is due the day the new term starts, unless that has gone.
      dueOn: span.startsOn > today ? span.startsOn : soonest,
      currency: rules.currency,
      covers: { gradeId: grade.id, span, termId: null },
    });
  }

  /** Whether the member's next term has been asked for and not yet settled. */
  async function renewalOpen(tx: Tx, memberId: string): Promise<boolean> {
    const row = await membershipDb(tx)
      .selectFrom('membership.charge')
      .select('id')
      .where('member_id', '=', memberId)
      .where('kind', '=', 'subscription')
      .where('status', '=', 'open')
      .where('term_id', 'is', null)
      .executeTakeFirst();
    return row !== undefined;
  }

  /** Makes someone a member: their number, what they are asked for, and their first term. */
  async function admit(
    tx: Tx,
    context: MembershipContext,
    member: MemberRow,
    grade: GradeRow,
    rules: RulesRow,
  ): Promise<void> {
    const today = await todayFor(tx);
    const isNew = member.joined_on === null;
    const latest = latestOf(member);
    const startsOn = firstDay(member, today);
    const costs = firstCosts(grade, rules, startsOn, isNew);
    const number = member.number ?? (await takeNumber(tx));
    try {
      await membershipDb(tx)
        .updateTable('membership.member')
        .set({
          status: 'member',
          grade_id: grade.id,
          number,
          joined_on: member.joined_on ?? today,
          returned_on: isNew ? null : today,
          ended_on: null,
          leaving_reason_id: null,
          updated_by: context.membership.id,
        })
        .where('id', '=', member.id)
        .execute();
    } catch (error) {
      if (constraintOf(error) === 'member_tenant_id_number_key') throw refuse('numberTaken');
      throw error;
    }
    const dueOn = addDays(today, rules.pay_days);
    if (costs.joining > 0) {
      await ask(tx, context, {
        memberId: member.id,
        kind: 'joining',
        words: chargeWords.joining(grade.name),
        amount: costs.joining,
        dueOn,
        currency: rules.currency,
      });
    }
    // Someone who comes back inside a term they had already paid for keeps it.
    if (latest.had && latest.endsOn === null) return;
    if (!isNew && (await resumeTerms(tx, context, member, grade, rules, today))) return;
    if (latest.endsOn !== null && latest.endsOn >= startsOn) return;
    const waits = rules.starts_when_paid && costs.subscription > 0;
    const termId = waits ? null : await startTerm(tx, context, member.id, grade.id, costs.span);
    if (costs.subscription > 0) {
      await ask(tx, context, {
        memberId: member.id,
        kind: 'subscription',
        words: chargeWords.subscription(grade.name),
        amount: costs.subscription,
        dueOn,
        currency: rules.currency,
        covers: { gradeId: grade.id, span: costs.span, termId },
      });
    }
  }

  /**
   * Gives someone who comes back what was left of the terms they had been
   * asked to pay for: leaving cut the one they were in, and took away one that
   * had not started. They run from today, one after another, to the days they
   * were for. One not started and only paid in part waits for the rest where
   * the organisation wants the money first, and so does everything after it.
   */
  async function resumeTerms(
    tx: Tx,
    context: MembershipContext,
    member: MemberRow,
    grade: GradeRow,
    rules: RulesRow,
    today: string,
  ): Promise<boolean> {
    const db = membershipDb(tx);
    const found = await db
      .selectFrom('membership.charge')
      .select('id')
      .where('member_id', '=', member.id)
      .where('kind', '=', 'subscription')
      .where('status', 'in', ['open', 'paid'])
      .where((eb) => eb.or([eb('covers_to', 'is', null), eb('covers_to', '>=', today)]))
      .execute();
    const charges = await holdCharges(
      tx,
      found.map(({ id }) => id),
    );
    const paid = await paidTowards(
      tx,
      charges.map(({ id }) => id),
    );
    const { endsOn } = latestOf(member);
    let from = endsOn !== null && endsOn >= today ? addDays(endsOn, 1) : today;
    let resumed = false;
    for (const charge of charges.sort((a, b) =>
      (a.covers_from ?? '').localeCompare(b.covers_from ?? ''),
    )) {
      if (charge.covers_to !== null && charge.covers_to < from) continue;
      if (charge.term_id === null) {
        if (charge.status === 'open' && rules.starts_when_paid) return true;
      } else if (charge.status === 'paid' && (paid.get(charge.id) ?? 0) < charge.amount) {
        // Part of a term they had begun was given back when they left, so that is settled.
        continue;
      }
      const termId = await startTerm(tx, context, member.id, grade.id, {
        startsOn: from,
        endsOn: charge.covers_to,
      });
      if (charge.term_id === null) {
        await db
          .updateTable('membership.charge')
          .set({ term_id: termId, covers_from: from, updated_by: context.membership.id })
          .where('id', '=', charge.id)
          .execute();
      }
      resumed = true;
      if (charge.covers_to === null) break;
      from = addDays(charge.covers_to, 1);
    }
    return resumed;
  }

  /**
   * Starts the term a subscription was for, once it is paid or waived. A
   * first term that waited for the money starts the day it came; a renewal
   * follows on from the last.
   */
  async function giveTerm(
    tx: Tx,
    context: MembershipContext,
    charge: HeldCharge,
    member: MemberRow,
    paidOn: string,
  ): Promise<void> {
    if (charge.kind !== 'subscription' || charge.term_id !== null) return;
    if (member.status !== 'member' || charge.grade_id === null || charge.covers_from === null) {
      return;
    }
    const rules = await rulesNow(tx);
    const grade = (await gradesById(tx)).get(charge.grade_id);
    const latest = latestOf(member);
    let span: Span = { startsOn: charge.covers_from, endsOn: charge.covers_to };
    if (!latest.had && paidOn > span.startsOn) {
      span = termFrom(paidOn, grade?.months ?? null, rules);
    }
    if (latest.had && (latest.endsOn === null || latest.endsOn >= span.startsOn)) {
      // Something else gave them a term meanwhile, so this one follows it.
      if (latest.endsOn === null) return;
      span = termFrom(addDays(latest.endsOn, 1), grade?.months ?? null, rules);
    }
    const termId = await startTerm(tx, context, member.id, charge.grade_id, span);
    await membershipDb(tx)
      .updateTable('membership.charge')
      .set({
        term_id: termId,
        covers_from: span.startsOn,
        covers_to: span.endsOn,
        updated_by: context.membership.id,
      })
      .where('id', '=', charge.id)
      .execute();
  }

  /** What was asked for terms that have not started, and that somebody or nobody has paid towards. */
  async function unstarted(tx: Tx, memberId: string, partPaid = false): Promise<string[]> {
    const rows = await membershipDb(tx)
      .selectFrom('membership.charge as c')
      .select('c.id')
      .where('c.member_id', '=', memberId)
      .where('c.kind', '=', 'subscription')
      .where('c.status', '=', 'open')
      .where('c.term_id', 'is', null)
      .where((eb) => {
        const paid = eb.exists(
          eb
            .selectFrom('membership.payment as p')
            .select('p.id')
            .whereRef('p.charge_id', '=', 'c.id'),
        );
        return partPaid ? paid : eb.not(paid);
      })
      .execute();
    return rows.map((row) => row.id);
  }

  /** Cancels what was asked for a term that never started, when a membership ends. */
  async function dropUnstarted(
    tx: Tx,
    context: MembershipContext,
    memberId: string,
  ): Promise<void> {
    for (const { id } of await holdCharges(tx, await unstarted(tx, memberId))) {
      await cancelCharge(tx, context, id);
    }
  }

  /**
   * Asks for a new grade's price, for as long as that grade lasts, where the
   * next term was asked for at the old one. A term that follows straight on
   * is asked for in full, and one from the day someone joined for its share.
   * One that has been paid towards keeps its price and its days, and is for
   * the new grade: staff ask for a difference, or give one back.
   */
  async function repriceRenewal(
    tx: Tx,
    context: MembershipContext,
    member: MemberRow,
    grade: GradeRow,
  ): Promise<void> {
    const rules = await rulesNow(tx);
    for (const charge of await holdCharges(tx, await unstarted(tx, member.id, true))) {
      const ends =
        charge.covers_to ??
        (charge.covers_from === null
          ? null
          : termFrom(charge.covers_from, grade.months, rules).endsOn);
      await membershipDb(tx)
        .updateTable('membership.charge')
        .set({
          grade_id: grade.id,
          words: chargeWords.subscription(grade.name),
          covers_to: ends,
          updated_by: context.membership.id,
        })
        .where('id', '=', charge.id)
        .execute();
    }
    for (const charge of await holdCharges(tx, await unstarted(tx, member.id))) {
      const { id, covers_from: startsOn } = charge;
      if (startsOn === null) continue;
      const span = termFrom(startsOn, grade.months, rules);
      const amount = nextPrice(grade, span, latestOf(member), rules);
      if (amount === 0) {
        await cancelCharge(tx, context, id);
        continue;
      }
      await membershipDb(tx)
        .updateTable('membership.charge')
        .set({
          grade_id: grade.id,
          words: chargeWords.subscription(grade.name),
          amount_minor: amount,
          covers_to: span.endsOn,
          updated_by: context.membership.id,
        })
        .where('id', '=', id)
        .execute();
      await context.audit.record({
        action: 'membership.charge.changed',
        entityId: id,
        changes: { 'membership.charge.amount_minor': { before: charge.amount, after: amount } },
      });
    }
  }

  /** Cancels an amount nobody has paid. The caller holds it, and one settled meanwhile stays as it is. */
  async function cancelCharge(tx: Tx, context: MembershipContext, chargeId: string): Promise<void> {
    const cancelled = await membershipDb(tx)
      .updateTable('membership.charge')
      .set({
        status: 'cancelled',
        settled_on: await todayFor(tx),
        updated_by: context.membership.id,
      })
      .where('id', '=', chargeId)
      .where('status', '=', 'open')
      .returning('id')
      .executeTakeFirst();
    if (cancelled === undefined) return;
    await context.audit.record({
      action: 'membership.charge.cancelled',
      entityId: chargeId,
      changes: { 'membership.charge.status': { before: 'open', after: 'cancelled' } },
    });
  }

  return {
    rulesNow,
    tell,
    startTerm,
    ask,
    takeNumber,
    nextTerm,
    renewalOpen,
    admit,
    giveTerm,
    dropUnstarted,
    repriceRenewal,
    cancelCharge,
  };
}
