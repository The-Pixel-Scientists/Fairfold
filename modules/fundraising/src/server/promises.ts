// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Regular gifts and pledges. What should have come in by now, what did and
// what is missing are worked out from the rows each time, by the pure
// functions in the contracts. Nothing is stored as paid or late.

import { currencyOf, formatDay, formatMoney, LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  dueDates,
  daysAfter,
  fundraisingMessages,
  fundraisingRefusals,
  paymentsInYear,
  promiseStanding,
  PROMISES_PAGE_SIZE,
  type Frequency,
  type FundraisingSettings,
  type PromiseDate,
  type PromiseFacts,
  type PromiseFilter,
  type PromiseInput,
  type PromiseKind,
  type PromiseList,
  type PromiseRecord,
  type PromiseRow,
  type PromiseStanding,
  type StopPromise,
  type Sum,
  type SupporterName,
} from '../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  fundraisingDb,
  isErased,
  iso,
  matches,
  onlyChanged,
  pageOf,
  refusing,
  staffOf,
  supporterOf,
  type Args,
  type FundraisingContext,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';
import { checkMoney } from './money.ts';
import { campaignNames, fundNames, namedOf } from './gifts.ts';
import { mayUse, readSettings, wordOf } from './settings.ts';

export interface PromiseParams {
  readonly params: { readonly promiseId: string };
}

const UNKEPT = ['note', 'stop_reason'];

/** One instalment as its history says it: "1 April 2027: £500". */
const instalment = (dueOn: string, amountMinor: number, currency: string) =>
  `${formatDay(dueOn)}: ${formatMoney({ amountMinor, currency: currencyOf(currency) })}`;

/** A promise with its days and what has come in for it. */
export interface PromiseWork {
  readonly id: string;
  readonly donorId: string;
  readonly currency: string;
  readonly methodKey: string;
  readonly campaignId: string | null;
  readonly askId: string | null;
  readonly facts: PromiseFacts;
  readonly standing: PromiseStanding;
}

/** Every promise there is, or the ones asked for, each with where it stands today. */
export async function readPromises(
  tx: Tx,
  today: string,
  lateDays: number,
  only: {
    readonly id?: string;
    readonly donor?: string;
    readonly campaigns?: readonly string[];
  } = {},
): Promise<PromiseWork[]> {
  const db = fundraisingDb(tx);
  if (only.campaigns?.length === 0) return [];
  let query = db.selectFrom('fundraising.promise as p');
  if (only.id !== undefined) query = query.where('p.id', '=', only.id);
  if (only.donor !== undefined) query = query.where('p.donor_party_id', '=', only.donor);
  if (only.campaigns !== undefined) query = query.where('p.campaign_id', 'in', [...only.campaigns]);
  const rows = await query
    .leftJoin(
      db
        .selectFrom('fundraising.gift')
        .select((eb) => ['promise_id', eb.fn.sum<string>('amount_minor').as('received')])
        .where('status', '=', 'recorded')
        .where('promise_id', 'is not', null)
        .groupBy('promise_id')
        .as('g'),
      'g.promise_id',
      'p.id',
    )
    .select((eb) => [
      'p.id',
      'p.kind',
      'p.donor_party_id',
      'p.amount_minor',
      'p.currency',
      'p.frequency',
      'p.method_key',
      eb.cast<string>('p.starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('p.ends_on', 'text').as('ends_on'),
      eb.cast<string | null>('p.stopped_on', 'text').as('stopped_on'),
      'p.campaign_id',
      'p.ask_id',
      'p.waived_minor',
      'g.received',
    ])
    .orderBy('p.created_at', 'desc')
    .orderBy('p.id')
    .execute();
  const pledges = rows.filter(({ kind }) => kind === 'pledge').map(({ id }) => id);
  const dates =
    pledges.length === 0
      ? []
      : await db
          .selectFrom('fundraising.promise_date')
          .select((eb) => [
            'promise_id',
            eb.cast<string>('due_on', 'text').as('due_on'),
            'amount_minor',
          ])
          .where('promise_id', 'in', pledges)
          .orderBy('due_on')
          .execute();
  const planned = new Map<string, PromiseDate[]>();
  for (const date of dates) {
    const some = planned.get(date.promise_id) ?? [];
    some.push({ dueOn: date.due_on, amountMinor: Number(date.amount_minor) });
    planned.set(date.promise_id, some);
  }
  return rows.map((row) => {
    const facts: PromiseFacts = {
      kind: row.kind as PromiseKind,
      amountMinor: Number(row.amount_minor),
      frequency: row.frequency as Frequency | null,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      stoppedOn: row.stopped_on,
      planned: planned.get(row.id) ?? [],
      receivedMinor: Number(row.received ?? 0),
      waivedMinor: Number(row.waived_minor),
    };
    return {
      id: row.id,
      donorId: row.donor_party_id,
      currency: row.currency,
      methodKey: row.method_key,
      campaignId: row.campaign_id,
      askId: row.ask_id,
      facts,
      standing: promiseStanding(facts, today, lateDays),
    };
  });
}

/** Whether it is still being paid, or still owed. */
export const isLive = ({ standing }: PromiseWork): boolean =>
  standing.state === 'missed' || standing.state === 'on_track';

/** Whether its next payment falls by `until`. */
export const isDue = ({ standing }: PromiseWork, until: string): boolean =>
  standing.next !== null && standing.next.dueOn <= until;

/** What the live regular gifts come to in a year, one sum for each currency. */
export function yearly(promises: readonly PromiseWork[]): Sum[] {
  return sums(
    promises.flatMap((work) =>
      isLive(work) && work.facts.frequency !== null
        ? [[work.currency, work.facts.amountMinor * paymentsInYear[work.facts.frequency]] as const]
        : [],
    ),
  );
}

/** Amounts added up, one sum for each currency there is. */
export function sums(amounts: readonly (readonly [string, number])[]): Sum[] {
  const found = new Map<string, number>();
  for (const [currency, amount] of amounts) {
    if (amount !== 0) found.set(currency, (found.get(currency) ?? 0) + amount);
  }
  return [...found]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([currency, amountMinor]) => ({ currency: currencyOf(currency), amountMinor }));
}

export async function describePromises(
  tx: Tx,
  settings: FundraisingSettings,
  names: ReadonlyMap<string, SupporterName>,
  promises: readonly PromiseWork[],
): Promise<PromiseRow[]> {
  const campaigns = await campaignNames(
    tx,
    promises.map(({ campaignId }) => campaignId),
  );
  return promises.map(({ facts, standing, ...work }) => ({
    id: work.id,
    kind: facts.kind,
    donor: supporterOf(names, work.donorId),
    amountMinor: facts.amountMinor,
    currency: currencyOf(work.currency),
    frequency: facts.frequency,
    method: wordOf(settings, 'methods', work.methodKey),
    startsOn: facts.startsOn,
    endsOn: facts.endsOn,
    campaign: namedOf(campaigns, work.campaignId),
    state: standing.state,
    receivedMinor: facts.receivedMinor,
    missedMinor: standing.missedMinor,
    next: standing.next,
  }));
}

export function promiseHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, fundraisingRefusals);

  async function listPromises({ tx, input }: Args<{ query: PromiseFilter }>): Promise<PromiseList> {
    const { q, show, kind, donor, campaign, page } = input.query;
    const settings = await readSettings(tx);
    const today = await deps.today(tx);
    const all = await readPromises(tx, today, settings.lateDays, {
      ...(donor === undefined ? {} : { donor }),
      ...(campaign === undefined ? {} : { campaigns: [campaign] }),
    });
    const names = await deps.supporters(
      tx,
      all.map(({ donorId }) => donorId),
    );
    const soon = daysAfter(today, settings.warnDays);
    const found = all
      .filter((work) => {
        if (kind !== '' && work.facts.kind !== kind) return false;
        if (q !== '' && !matches(q, names.get(work.donorId)?.name)) return false;
        if (show === 'live') return isLive(work);
        if (show === 'missed') return work.standing.state === 'missed';
        if (show === 'due') return isDue(work, soon);
        return show === 'all' || !isLive(work);
      })
      .toSorted(
        (a, b) =>
          // What is missing first, then what is due soonest.
          Number(b.standing.missedMinor > 0) - Number(a.standing.missedMinor > 0) ||
          (a.standing.next?.dueOn ?? '9999').localeCompare(b.standing.next?.dueOn ?? '9999') ||
          supporterOf(names, a.donorId).name.localeCompare(
            supporterOf(names, b.donorId).name,
            LANGUAGE,
          ) ||
          a.id.localeCompare(b.id),
      );
    const { rows, page: shown } = pageOf(found, page, PROMISES_PAGE_SIZE);
    return {
      promises: await describePromises(tx, settings, names, rows),
      total: found.length,
      page: shown,
      pageSize: PROMISES_PAGE_SIZE,
      yearly: yearly(found),
      missed: sums(found.map((work) => [work.currency, work.standing.missedMinor] as const)),
    };
  }

  async function readPromise(tx: Tx, promiseId: string): Promise<PromiseRecord> {
    const settings = await readSettings(tx);
    const today = await deps.today(tx);
    const [work] = await readPromises(tx, today, settings.lateDays, { id: promiseId });
    if (work === undefined) throw deps.notFound();
    const db = fundraisingDb(tx);
    const row = await db
      .selectFrom('fundraising.promise as p')
      .leftJoin('fundraising.ask as k', 'k.id', 'p.ask_id')
      .select([
        'p.fund_id',
        'p.note',
        'p.stop_reason',
        'p.created_at',
        'p.updated_at',
        'p.created_by',
        'k.id as ask_id',
        'k.name as ask_name',
      ])
      .where('p.id', '=', promiseId)
      .executeTakeFirstOrThrow();
    const { gifts } = await db
      .selectFrom('fundraising.gift')
      .select((eb) => eb.fn.countAll<string>().as('gifts'))
      .where('promise_id', '=', promiseId)
      .where('status', '=', 'recorded')
      .executeTakeFirstOrThrow();
    const names = await deps.supporters(tx, [work.donorId]);
    const [described] = await describePromises(tx, settings, names, [work]);
    if (described === undefined) throw deps.notFound();
    return {
      ...described,
      fund: namedOf(await fundNames(deps, tx, [row.fund_id]), row.fund_id),
      ask: row.ask_id === null ? null : { id: row.ask_id, name: row.ask_name ?? '' },
      note: row.note,
      stoppedOn: work.facts.stoppedOn,
      stopReason: row.stop_reason,
      dates: dueDates(work.facts, today, settings.lateDays),
      planned: [...work.facts.planned],
      gifts: Number(gifts),
      waivedMinor: work.facts.waivedMinor,
      recordedBy: staffOf(await deps.memberNames(tx, [row.created_by]), row.created_by),
      recordedAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  const getPromise = ({ tx, input }: Args<PromiseParams>): Promise<PromiseRecord> =>
    readPromise(tx, input.params.promiseId);

  const values = (body: PromiseInput) => ({
    donor_party_id: body.donorId,
    amount_minor: body.amountMinor,
    currency: body.currency,
    frequency: body.frequency,
    method_key: body.methodKey,
    starts_on: body.startsOn,
    ends_on: body.endsOn,
    campaign_id: body.campaignId,
    fund_id: body.fundId,
    ask_id: body.askId,
    note: body.note,
  });

  interface Had {
    readonly donor_party_id: string;
    readonly method_key: string | null;
    readonly currency: string;
    readonly campaign_id: string | null;
    readonly fund_id: string | null;
    readonly ask_id: string | null;
  }

  async function check(tx: Tx, body: PromiseInput, had: Had | null): Promise<void> {
    if (!mayUse(await readSettings(tx), 'methods', body.methodKey, had?.method_key)) {
      throw field('methodKey', fundraisingMessages.method);
    }
    if (
      body.donorId !== had?.donor_party_id &&
      !(await deps.supporters(tx, [body.donorId])).has(body.donorId)
    ) {
      throw field('donorId', fundraisingMessages.donor);
    }
    await checkMoney(deps, tx, body, had);
    // Gifts on it count towards the ask, so both are in one currency.
    if (body.askId !== null && (body.askId !== had?.ask_id || body.currency !== had.currency)) {
      const ask = await fundraisingDb(tx)
        .selectFrom('fundraising.ask')
        .select('currency')
        .where('id', '=', body.askId)
        .executeTakeFirst();
      if (ask === undefined) throw field('askId', fundraisingMessages.ask);
      if (ask.currency !== body.currency) throw field('askId', fundraisingMessages.askCurrency);
    }
  }

  async function setDates(
    tx: Tx,
    context: FundraisingContext,
    promiseId: string,
    dates: readonly PromiseDate[],
  ): Promise<void> {
    if (dates.length === 0) return;
    await fundraisingDb(tx)
      .insertInto('fundraising.promise_date')
      .values((eb) =>
        dates.map(({ dueOn, amountMinor }) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          promise_id: promiseId,
          due_on: dueOn,
          amount_minor: amountMinor,
          created_by: context.membership.id,
        })),
      )
      .execute();
  }

  async function createPromise({
    tx,
    context,
    input: { body },
  }: Args<{ body: PromiseInput }>): Promise<PromiseRecord> {
    await check(tx, body, null);
    const row = { kind: body.kind, ...values(body) };
    const { id } = await fundraisingDb(tx)
      .insertInto('fundraising.promise')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...row,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await setDates(tx, context, id, body.dates);
    await context.audit.record({
      action: 'fundraising.promise.created',
      entityId: id,
      changes: {
        ...changesBetween('fundraising.promise', {}, row, UNKEPT),
        ...(body.dates.length === 0
          ? {}
          : { 'fundraising.promise_date.due_on': { after: body.dates.map(({ dueOn }) => dueOn) } }),
      },
    });
    return readPromise(tx, id);
  }

  async function locked(tx: Tx, promiseId: string) {
    const row = await fundraisingDb(tx)
      .selectFrom('fundraising.promise')
      .select((eb) => [
        'kind',
        'donor_party_id',
        'amount_minor',
        'currency',
        'frequency',
        'method_key',
        eb.cast<string>('starts_on', 'text').as('starts_on'),
        eb.cast<string | null>('ends_on', 'text').as('ends_on'),
        eb.cast<string | null>('stopped_on', 'text').as('stopped_on'),
        'campaign_id',
        'fund_id',
        'ask_id',
        'note',
        'stop_reason',
        'waived_minor',
      ])
      .where('id', '=', promiseId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return {
      ...row,
      amount_minor: Number(row.amount_minor),
      waived_minor: Number(row.waived_minor),
    };
  }

  async function updatePromise({
    tx,
    context,
    input: { params, body },
  }: Args<PromiseParams & { body: PromiseInput }>): Promise<PromiseRecord> {
    const { promiseId } = params;
    const before = await locked(tx, promiseId);
    if (body.kind !== before.kind) throw field('kind', fundraisingMessages.promiseKind);
    await check(tx, body, before);
    const after = values(body);
    const db = fundraisingDb(tx);
    if (after.donor_party_id !== before.donor_party_id || after.currency !== before.currency) {
      const gift = await db
        .selectFrom('fundraising.gift')
        .select('id')
        .where('promise_id', '=', promiseId)
        .limit(1)
        .executeTakeFirst();
      if (gift !== undefined) throw deps.refuse(409, fundraisingRefusals.promiseGifts);
    }
    const had = await db
      .selectFrom('fundraising.promise_date')
      .select((eb) => [eb.cast<string>('due_on', 'text').as('due_on'), 'amount_minor'])
      .where('promise_id', '=', promiseId)
      .orderBy('due_on')
      .execute();
    const dates = body.dates.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn));
    const moved =
      JSON.stringify(had.map((date) => [date.due_on, Number(date.amount_minor)])) !==
      JSON.stringify(dates.map((date) => [date.dueOn, date.amountMinor]));
    const changes = {
      ...changesBetween('fundraising.promise', before, after, UNKEPT),
      ...(moved
        ? {
            'fundraising.promise_date.due_on': {
              before: had.map((date) => date.due_on),
              after: dates.map(({ dueOn }) => dueOn),
            },
            // In words with its day, since the dates alone never said what was promised.
            'fundraising.promise_date.amount_minor': {
              before: had.map((date) =>
                instalment(date.due_on, Number(date.amount_minor), before.currency),
              ),
              after: dates.map((date) => instalment(date.dueOn, date.amountMinor, body.currency)),
            },
          }
        : {}),
    };
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        db
          .updateTable('fundraising.promise')
          .set({ ...onlyChanged(before, after), updated_by: context.membership.id })
          .where('id', '=', promiseId)
          .execute(),
      );
      if (moved) {
        await db
          .deleteFrom('fundraising.promise_date')
          .where('promise_id', '=', promiseId)
          .execute();
        await setDates(tx, context, promiseId, dates);
      }
      await context.audit.record({
        action: 'fundraising.promise.changed',
        entityId: promiseId,
        changes,
      });
    }
    return readPromise(tx, promiseId);
  }

  async function set(
    { tx, context }: { tx: Tx; context: FundraisingContext },
    promiseId: string,
    action: 'stopped' | 'resumed' | 'waived',
    before: Readonly<Record<string, unknown>>,
    after: { stopped_on?: string | null; stop_reason?: string; waived_minor?: number },
  ): Promise<PromiseRecord> {
    await fundraisingDb(tx)
      .updateTable('fundraising.promise')
      .set({ ...after, updated_by: context.membership.id })
      .where('id', '=', promiseId)
      .execute();
    await context.audit.record({
      action: `fundraising.promise.${action}`,
      entityId: promiseId,
      changes: changesBetween('fundraising.promise', before, after, UNKEPT),
    });
    return readPromise(tx, promiseId);
  }

  async function stopPromise({
    tx,
    context,
    input: { params, body },
  }: Args<PromiseParams & { body: StopPromise }>): Promise<PromiseRecord> {
    const before = await locked(tx, params.promiseId);
    if (before.stopped_on !== null) throw deps.refuse(409, fundraisingRefusals.promiseStopped);
    if (body.stoppedOn < before.starts_on) {
      throw field('stoppedOn', fundraisingMessages.stoppedOn);
    }
    return set({ tx, context }, params.promiseId, 'stopped', before, {
      stopped_on: body.stoppedOn,
      stop_reason: body.reason,
    });
  }

  async function resumePromise({
    tx,
    context,
    input: { params },
  }: Args<PromiseParams>): Promise<PromiseRecord> {
    const before = await locked(tx, params.promiseId);
    if (before.stopped_on === null) throw deps.refuse(409, fundraisingRefusals.promiseRunning);
    // Nothing more is recorded from them, so it would only ever be missed.
    if (await isErased(tx, before.donor_party_id)) {
      throw deps.refuse(409, fundraisingRefusals.promiseErased);
    }
    return set({ tx, context }, params.promiseId, 'resumed', before, {
      stopped_on: null,
      stop_reason: '',
    });
  }

  /** Stops waiting for what is missing today. What falls due later is still expected. */
  async function waivePromise({
    tx,
    context,
    input: { params },
  }: Args<PromiseParams>): Promise<PromiseRecord> {
    const { promiseId } = params;
    const before = await locked(tx, promiseId);
    const { lateDays } = await readSettings(tx);
    const [work] = await readPromises(tx, await deps.today(tx), lateDays, { id: promiseId });
    if (work === undefined || work.standing.missedMinor === 0) return readPromise(tx, promiseId);
    return set({ tx, context }, promiseId, 'waived', before, {
      waived_minor: before.waived_minor + work.standing.missedMinor,
    });
  }

  return {
    listPromises,
    getPromise,
    readPromise,
    createPromise,
    updatePromise,
    stopPromise,
    resumePromise,
    waivePromise,
  };
}
