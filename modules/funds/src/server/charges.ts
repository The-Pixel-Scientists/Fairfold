// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Charges for looking after a fund (ADR 0133): the organisation's own rules,
// the funds under each, and what is due. A charge that is due is worked out
// each time it is read. It moves money in the fund only once a member takes
// it, and is refused where it no longer comes to what they saw.

import { addDays, currencyOf, type Currency } from '@pixel-scientists/domain/platform';

import {
  chargeGivenBack,
  fundsMessages,
  fundsRefusals,
  standingOn,
  stretchAt,
  stretchesOver,
  workedCharge,
  type ChargeBasis,
  type ChargeEvery,
  type ChargeMeasure,
  type ChargeRule,
  type ChargeRuleChange,
  type ChargeRuleInput,
  type ChargeRuleList,
  type ChargesTaken,
  type DueCharge,
  type DueChargeList,
  type FundCharge,
  type FundChargeEnd,
  type FundChargeInput,
  type FundCharges,
  type Measured,
  type Movement,
  type Stretch,
  type TakeCharges,
} from '../contracts/index.ts';
import {
  movedAll,
  readBook,
  readFundRecords,
  readLatestFigures,
  type Book,
  type FundRecord,
} from './book.ts';
import {
  changesBetween,
  constraintOf,
  fieldProblem,
  fundsDb,
  iso,
  type Args,
  type FundsDependencies,
  type Tx,
} from './context.ts';

type Rule = Omit<ChargeRule, 'funds'>;

/** A fund under a rule: a row of funds.fund_charge. */
interface FundChargeRecord {
  readonly id: string;
  readonly fundId: string;
  readonly rule: Rule;
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly updatedAt: string;
}

export interface FundParams {
  readonly params: { readonly fundId: string };
}

type Funds = ReadonlyMap<string, Pick<FundRecord, 'name'>>;

/** The rules by name, those archived last. */
async function readRules(tx: Tx, funds: Funds): Promise<Rule[]> {
  const rows = await fundsDb(tx)
    .selectFrom('funds.charge_rule')
    .select([
      'id',
      'name',
      'currency',
      'basis',
      'rate',
      'amount_minor',
      'measured',
      'counts_gift_aid',
      'every',
      'from_capital',
      'to_fund_id',
      'archived_at',
      'updated_at',
    ])
    .orderBy((eb) => eb('archived_at', 'is not', null))
    .orderBy((eb) => eb.fn('lower', ['name']))
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    currency: currencyOf(row.currency),
    basis: row.basis as ChargeBasis,
    rate: row.rate,
    amountMinor: row.amount_minor === null ? null : Number(row.amount_minor),
    measured: row.measured as ChargeMeasure | null,
    countsGiftAid: row.counts_gift_aid,
    every: row.every as ChargeEvery,
    fromCapital: row.from_capital,
    toFund:
      row.to_fund_id === null
        ? null
        : { id: row.to_fund_id, name: funds.get(row.to_fund_id)?.name ?? '' },
    archived: row.archived_at !== null,
    updatedAt: iso(row.updated_at),
  }));
}

/** Every fund under a rule, in the order they started. */
export async function readFundCharges(tx: Tx, funds: Funds): Promise<FundChargeRecord[]> {
  const rules = new Map((await readRules(tx, funds)).map((rule) => [rule.id, rule]));
  const rows = await fundsDb(tx)
    .selectFrom('funds.fund_charge')
    .select((eb) => [
      'id',
      'fund_id',
      'rule_id',
      eb.cast<string>('starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('ends_on', 'text').as('ends_on'),
      'updated_at',
    ])
    .orderBy('funds.fund_charge.starts_on')
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return rows.flatMap((row) => {
    const rule = rules.get(row.rule_id);
    return rule === undefined
      ? []
      : [
          {
            id: row.id,
            fundId: row.fund_id,
            rule,
            startsOn: row.starts_on,
            endsOn: row.ends_on,
            updatedAt: iso(row.updated_at),
          },
        ];
  });
}

const termOf = ({ rule, startsOn, endsOn }: FundChargeRecord) => ({
  every: rule.every,
  startsOn,
  endsOn,
});

/** The stretches already charged for, by their first day. */
const takenOf = (book: Book, { id, fundId }: FundChargeRecord): ReadonlyMap<string, string> =>
  new Map(
    book
      .entriesOf(fundId)
      .flatMap(({ due }) => (due?.fundChargeId === id ? [[due.from, due.to] as const] : [])),
  );

/** What was in the fund at each end of a stretch, and what gifts came in during it. */
function measure(
  book: Book,
  /** Everything that moved the fund, worked out once for all its stretches. */
  moved: readonly Movement[],
  { fundId, rule }: FundChargeRecord,
  { from, to }: Stretch,
): Measured {
  const keepsCapital = book.funds.get(fundId)?.keepsCapital ?? false;
  const figures = book.figuresOf(fundId);
  // Charges taken on the last day do not lower what that day's charge is worked out on, even once
  // a balance for that day has them in it.
  const isCharge = (movement: { readonly kind: string; readonly on: string }) =>
    movement.kind === 'charge' && movement.on === to;
  const after = standingOn(
    to,
    figures.map((figure) => {
      if (figure.asAt !== to) return figure;
      const inIt = book
        .entriesOf(fundId)
        .filter(
          (entry) =>
            entry.fundId === fundId &&
            entry.kind === 'charge' &&
            entry.on === to &&
            entry.createdAt <= figure.createdAt &&
            !figure.leftOutIds.has(entry.id),
        )
        .reduce((sum, { amountMinor }) => sum + amountMinor, 0);
      return {
        ...figure,
        amountMinor: figure.amountMinor + inIt,
        leftOut: figure.leftOut.filter((movement) => !isCharge(movement)),
      };
    }),
    moved.filter((movement) => !isCharge(movement)),
    keepsCapital,
  );
  return {
    beforeMinor: standingOn(addDays(from, -1), figures, moved, keepsCapital)?.totalMinor ?? null,
    afterMinor: after?.totalMinor ?? null,
    giftsMinor: book
      .incomeOf(fundId)
      // By the day each was received, which stays the same when it is paid in to the bank later.
      .filter(
        ({ on, kind }) =>
          on >= from &&
          on <= to &&
          (kind === 'gift' || (kind === 'gift_aid' && rule.countsGiftAid)),
      )
      .reduce(
        (sum, { state, amountMinor }) => sum + (state === 'received' ? amountMinor : -amountMinor),
        0,
      ),
  };
}

/** Every charge that is due on an open fund and not taken, by fund, the oldest first. */
export async function readDue(tx: Tx, book: Book, onlyFund?: string): Promise<DueCharge[]> {
  const charges = Map.groupBy(await readFundCharges(tx, book.funds), ({ fundId }) => fundId);
  const latestOf = (fundId: string) => book.figuresOf(fundId)[0]?.asAt ?? null;
  return [...book.funds.values()].flatMap((fund) => {
    if (fund.closedAt !== null || (onlyFund !== undefined && fund.id !== onlyFund)) return [];
    const charged = charges.get(fund.id) ?? [];
    if (charged.length === 0) return [];
    const moved = movedAll(book, fund.id);
    return charged
      .flatMap((charge) => {
        const taken = takenOf(book, charge);
        return stretchesOver(termOf(charge), book.today)
          .filter(({ from }) => !taken.has(from))
          .map((stretch): DueCharge => {
            const measured = measure(book, moved, charge, stretch);
            const worked = workedCharge(charge.rule, stretch, measured);
            return {
              fundChargeId: charge.id,
              fund: { id: fund.id, name: fund.name },
              currency: fund.currency,
              rule: charge.rule,
              from: stretch.from,
              to: stretch.to,
              baseMinor: worked?.baseMinor ?? null,
              workedMinor: worked?.amountMinor ?? null,
              givenBack: chargeGivenBack(charge.rule, measured),
              latestFigure: latestOf(fund.id),
              latestFigurePaidTo:
                charge.rule.toFund === null ? null : latestOf(charge.rule.toFund.id),
            };
          });
      })
      .toSorted((a, b) => a.from.localeCompare(b.from) || a.rule.name.localeCompare(b.rule.name));
  });
}

/** How far ahead a charge can be told to end. */
const MONTHS_AHEAD = 366;

/** The days a charge can end after: none before the last that was charged for. */
function endsOf(charge: FundChargeRecord, taken: ReadonlyMap<string, string>, today: string) {
  const term = termOf(charge);
  const last = [...taken.values()].toSorted().at(-1);
  const ends = last === undefined ? [addDays(charge.startsOn, -1)] : [];
  const furthest = addDays(today > charge.startsOn ? today : charge.startsOn, MONTHS_AHEAD);
  for (let index = 0; ; index += 1) {
    const { to } = stretchAt(term, index);
    if (to > furthest) return ends;
    if (last === undefined || to >= last) ends.push(to);
  }
}

/** The first stretch not charged for yet. Null once the charge has ended and all are taken. */
function nextOf(charge: FundChargeRecord, taken: ReadonlyMap<string, string>) {
  const term = termOf(charge);
  for (let index = 0; ; index += 1) {
    const { from, to } = stretchAt(term, index);
    if (term.endsOn !== null && to > term.endsOn) return null;
    if (!taken.has(from)) return { from, to };
  }
}

/** A charge that ended before its first day was put on by mistake, and covered nothing. */
const covered = ({ startsOn, endsOn }: FundChargeRecord) => endsOn === null || endsOn >= startsOn;

export function chargeHandlers(deps: FundsDependencies) {
  const field = fieldProblem(deps);

  /** Two members changing one fund's charges at once wait for each other. */
  async function hold(tx: Tx, fundIds: readonly string[]) {
    if (fundIds.length === 0) return;
    await fundsDb(tx)
      .selectFrom('funds.fund')
      .select('id')
      .where('id', 'in', [...fundIds])
      .orderBy('id')
      .forUpdate()
      .execute();
  }

  async function readRuleList(tx: Tx): Promise<ChargeRuleList> {
    const today = await deps.today(tx);
    const funds = await readFundRecords(tx);
    const rules = await readRules(tx, funds);
    const under = (await readFundCharges(tx, funds)).filter(
      ({ fundId, endsOn }) =>
        funds.get(fundId)?.closedAt === null && (endsOn === null || endsOn >= today),
    );
    const latest = await readLatestFigures(tx);
    const tenant = await fundsDb(tx)
      .selectFrom('app.tenant')
      .select(['base_currency', 'award_currencies'])
      .executeTakeFirstOrThrow();
    return {
      rules: rules.map((rule) => ({
        ...rule,
        funds: new Set(
          under.filter((charge) => charge.rule.id === rule.id).map(({ fundId }) => fundId),
        ).size,
      })),
      funds: [...funds.values()]
        .filter(({ closedAt }) => closedAt === null)
        .map(({ id, name, currency }) => ({
          id,
          name,
          currency,
          latestFigure: latest.get(id) ?? null,
        })),
      currencies: [...new Set([tenant.base_currency, ...tenant.award_currencies])].map(currencyOf),
    };
  }

  const listChargeRules = ({ tx }: Args<unknown>) => readRuleList(tx);

  async function nameOnce<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (constraintOf(error) === 'charge_rule_name_once') {
        throw deps.refuse(409, fundsRefusals.chargeNameTaken);
      }
      throw error;
    }
  }

  /** A fund a charge can be paid to is open and in the same currency. */
  async function checkPaidTo(tx: Tx, fundId: string | null, currency: Currency) {
    if (fundId === null) return;
    const row = await fundsDb(tx)
      .selectFrom('funds.fund')
      .select(['currency', 'closed_at'])
      .where('id', '=', fundId)
      .executeTakeFirst();
    if (row === undefined || row.closed_at !== null || row.currency !== currency) {
      throw field('toFundId', fundsMessages.fund);
    }
  }

  async function createChargeRule({
    tx,
    context,
    input: { body },
  }: Args<{ body: ChargeRuleInput }>): Promise<ChargeRuleList> {
    await checkPaidTo(tx, body.toFundId, body.currency);
    const values = {
      name: body.name,
      currency: body.currency,
      basis: body.basis,
      rate: body.rate,
      amount_minor: body.amountMinor,
      measured: body.measured,
      counts_gift_aid: body.countsGiftAid,
      every: body.every,
      from_capital: body.fromCapital,
      to_fund_id: body.toFundId,
    };
    const { id } = await nameOnce(() =>
      fundsDb(tx)
        .insertInto('funds.charge_rule')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...values,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'funds.charge_rule.created',
      entityId: id,
      changes: changesBetween('funds.charge_rule', {}, values),
    });
    return readRuleList(tx);
  }

  async function changeChargeRule({
    tx,
    context,
    input,
  }: Args<{
    params: { ruleId: string };
    body: ChargeRuleChange;
  }>): Promise<ChargeRuleList> {
    const { ruleId } = input.params;
    const { name, archived } = input.body;
    const db = fundsDb(tx);
    const before = await db
      .selectFrom('funds.charge_rule')
      .select(['name', 'archived_at'])
      .where('id', '=', ruleId)
      .forUpdate()
      .executeTakeFirst();
    if (before === undefined) throw deps.notFound();
    const was = before.archived_at !== null;
    if (before.name === name && was === archived) return readRuleList(tx);
    await nameOnce(() =>
      db
        .updateTable('funds.charge_rule')
        .set((eb) => ({
          name,
          updated_by: context.membership.id,
          ...(was === archived ? {} : { archived_at: archived ? eb.fn<Date>('now', []) : null }),
        }))
        .where('id', '=', ruleId)
        .execute(),
    );
    await context.audit.record({
      action: 'funds.charge_rule.changed',
      entityId: ruleId,
      changes: {
        ...changesBetween('funds.charge_rule', { name: before.name }, { name }),
        // The database sets the time, so the event says only which way it went.
        ...(was === archived
          ? {}
          : { 'funds.charge_rule.archived_at': { before: was, after: archived } }),
      },
    });
    return readRuleList(tx);
  }

  async function readOf(tx: Tx, fundId: string): Promise<FundCharges> {
    const book = await readBook(deps, tx);
    const fund = book.funds.get(fundId);
    if (fund === undefined) throw deps.notFound();
    const charges = (await readFundCharges(tx, book.funds)).filter(
      (charge) => charge.fundId === fundId,
    );
    return {
      currency: fund.currency,
      charges: charges.map((charge): FundCharge => {
        const taken = takenOf(book, charge);
        return {
          id: charge.id,
          rule: charge.rule,
          startsOn: charge.startsOn,
          endsOn: charge.endsOn,
          ends: endsOf(charge, taken, book.today),
          next: nextOf(charge, taken),
          updatedAt: charge.updatedAt,
        };
      }),
      rules: (await readRules(tx, book.funds)).filter(
        (rule) => !rule.archived && rule.currency === fund.currency && rule.toFund?.id !== fundId,
      ),
    };
  }

  const listFundCharges = ({ tx, input }: Args<FundParams>) => readOf(tx, input.params.fundId);

  /** The fund, which is open, with its charges, held against anyone else changing them. */
  async function openFund(tx: Tx, fundId: string) {
    await hold(tx, [fundId]);
    const funds = await readFundRecords(tx);
    const fund = funds.get(fundId);
    if (fund === undefined) throw deps.notFound();
    if (fund.closedAt !== null) throw deps.refuse(409, fundsRefusals.fundClosed);
    const charges = (await readFundCharges(tx, funds)).filter((each) => each.fundId === fundId);
    return { fund, funds, charges };
  }

  async function startFundCharge({
    tx,
    context,
    input,
  }: Args<FundParams & { body: FundChargeInput }>): Promise<FundCharges> {
    const { fundId } = input.params;
    const { ruleId, startsOn } = input.body;
    const { fund, funds, charges } = await openFund(tx, fundId);
    const rule = (await readRules(tx, funds)).find(({ id }) => id === ruleId);
    if (rule === undefined || rule.currency !== fund.currency) {
      throw field('ruleId', fundsMessages.chargeRule);
    }
    if (rule.archived) throw deps.refuse(409, fundsRefusals.chargeArchived);
    if (rule.toFund?.id === fundId) throw deps.refuse(409, fundsRefusals.chargeSelf);
    const same = charges.filter((charge) => charge.rule.id === ruleId && covered(charge));
    if (same.some(({ endsOn }) => endsOn === null)) {
      throw deps.refuse(409, fundsRefusals.chargeOnFund);
    }
    if (same.some(({ endsOn }) => endsOn !== null && endsOn >= startsOn)) {
      throw field('startsOn', fundsMessages.chargeAgain);
    }
    await fundsDb(tx)
      .insertInto('funds.fund_charge')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        fund_id: fundId,
        rule_id: ruleId,
        currency: fund.currency,
        starts_on: startsOn,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .execute();
    await context.audit.record({
      action: 'funds.fund.charge_started',
      entityId: fundId,
      changes: {
        'funds.fund_charge.rule_id': { after: ruleId },
        'funds.fund_charge.starts_on': { after: startsOn },
      },
    });
    return readOf(tx, fundId);
  }

  async function endFundCharge({
    tx,
    context,
    input,
  }: Args<{
    params: { fundId: string; fundChargeId: string };
    body: FundChargeEnd;
  }>): Promise<FundCharges> {
    const { fundId, fundChargeId } = input.params;
    const { endsOn } = input.body;
    const { charges } = await openFund(tx, fundId);
    const charge = charges.find(({ id }) => id === fundChargeId);
    if (charge === undefined) throw deps.notFound();
    if (charge.endsOn === endsOn) return readOf(tx, fundId);
    const book = await readBook(deps, tx);
    const taken = takenOf(book, charge);
    if (endsOn !== null) {
      if ([...taken.values()].some((to) => to > endsOn)) {
        throw deps.refuse(409, fundsRefusals.chargeUsed);
      }
      if (!endsOf(charge, taken, book.today).includes(endsOn)) {
        throw field('endsOn', fundsMessages.chargeEnds);
      }
    }
    // One that goes on longer must not run into the next time the fund was put under the rule.
    const next = charges.find(
      (other) =>
        other.id !== charge.id &&
        other.rule.id === charge.rule.id &&
        covered(other) &&
        other.startsOn >= charge.startsOn &&
        (endsOn === null || other.startsOn <= endsOn),
    );
    if (next !== undefined) throw deps.refuse(409, fundsRefusals.chargeOnFund);
    await fundsDb(tx)
      .updateTable('funds.fund_charge')
      .set({ ends_on: endsOn, updated_by: context.membership.id })
      .where('id', '=', fundChargeId)
      .execute();
    await context.audit.record({
      action: 'funds.fund.charge_ended',
      entityId: fundId,
      changes: {
        'funds.fund_charge.rule_id': { after: charge.rule.id },
        'funds.fund_charge.ends_on': { before: charge.endsOn, after: endsOn },
      },
    });
    return readOf(tx, fundId);
  }

  async function listDueCharges({
    tx,
    input,
  }: Args<{ query: { fund?: string | undefined } }>): Promise<DueChargeList> {
    const book = await readBook(deps, tx);
    return { today: book.today, due: await readDue(tx, book, input.query.fund) };
  }

  async function takeDueCharges({
    tx,
    context,
    input: { body },
  }: Args<{ body: TakeCharges }>): Promise<ChargesTaken> {
    const { on, charges } = body;
    const db = fundsDb(tx);
    const ofFund = await db
      .selectFrom('funds.fund_charge')
      .select(['id', 'fund_id'])
      .where(
        'id',
        'in',
        charges.map(({ fundChargeId }) => fundChargeId),
      )
      .execute();
    await hold(tx, [...new Set(ofFund.map(({ fund_id }) => fund_id))]);
    const book = await readBook(deps, tx);
    if (on > book.today) throw field('on', fundsMessages.chargeOn);
    const due = new Map(
      (await readDue(tx, book)).map((each) => [`${each.fundChargeId} ${each.from}`, each]),
    );
    const rows = charges.map((asked, index) => {
      const found = due.get(`${asked.fundChargeId} ${asked.from}`);
      // Taken by someone else, ended, or never due: either way the page is out of date.
      if (found === undefined) throw deps.refuse(409, fundsRefusals.chargeChanged);
      if (found.workedMinor === null) throw deps.refuse(409, fundsRefusals.chargeNoFigure);
      if (found.workedMinor !== asked.workedMinor) {
        throw deps.refuse(409, fundsRefusals.chargeChanged);
      }
      if (on < found.to) throw field('on', fundsMessages.chargeOn);
      if (asked.amountMinor !== found.workedMinor && asked.note === '') {
        throw field(`charges.${String(index)}.note`, fundsMessages.chargeNote);
      }
      const { toFund, fromCapital } = found.rule;
      if (toFund !== null && book.funds.get(toFund.id)?.closedAt !== null) {
        throw deps.refuse(409, fundsRefusals.chargeToClosed);
      }
      return {
        fund_id: found.fund.id,
        kind: 'charge',
        moved_on: on,
        amount_minor: asked.amountMinor,
        currency: found.currency,
        on_capital: fromCapital && (book.funds.get(found.fund.id)?.keepsCapital ?? false),
        note: asked.note,
        to_fund_id: toFund?.id ?? null,
        fund_charge_id: found.fundChargeId,
        covers_from: found.from,
        covers_to: found.to,
        base_minor: found.baseMinor,
        worked_minor: found.workedMinor,
        created_by: context.membership.id,
      };
    });
    try {
      await db
        .insertInto('funds.entry')
        .values((eb) =>
          rows.map((row) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...row })),
        )
        .execute();
    } catch (error) {
      if (constraintOf(error) === 'entry_charged_once') {
        throw deps.refuse(409, fundsRefusals.entryTaken);
      }
      throw error;
    }
    for (const row of rows) {
      await context.audit.record({
        action: 'funds.fund.entry_added',
        entityId: row.fund_id,
        changes: {
          'funds.entry.kind': { after: row.kind },
          'funds.entry.moved_on': { after: row.moved_on },
          'funds.entry.amount_minor': { after: row.amount_minor },
          'funds.entry.worked_minor': { after: row.worked_minor },
          'funds.entry.covers_from': { after: row.covers_from },
          'funds.entry.covers_to': { after: row.covers_to },
          ...(row.note === '' ? {} : { 'funds.entry.note': {} }),
        },
      });
    }
    const after = await readBook(deps, tx);
    return {
      today: after.today,
      due: await readDue(tx, after),
      taken: rows.length,
      takenAt: iso(new Date()),
    };
  }

  return {
    listChargeRules,
    createChargeRule,
    changeChargeRule,
    listFundCharges,
    startFundCharge,
    endFundCharge,
    listDueCharges,
    takeDueCharges,
  };
}
