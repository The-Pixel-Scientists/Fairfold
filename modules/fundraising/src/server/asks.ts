// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The pipeline. An ask closes when it reaches a stage the organisation says
// ends it, and opens again when it moves back. Totals by stage are in the
// organisation's own currency; an ask in another is on the list and in no
// total, because nothing here changes one currency into another.

import { currencyOf, LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  ASKS_PAGE_SIZE,
  daysAfter,
  fundraisingMessages,
  fundraisingRefusals,
  likelyOf,
  promiseName,
  type Ask,
  type AskFilter,
  type AskInput,
  type AskList,
  type AskRow,
  type FundraisingSettings,
  type MoveAsk,
  type StageTotal,
} from '../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  fundraisingDb,
  iso,
  matches,
  onlyChanged,
  pageOf,
  readTenant,
  refusing,
  staffOf,
  supporterOf,
  type Args,
  type FundraisingContext,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';
import { campaignNames, fundNames, namedOf } from './gifts.ts';
import { checkMoney } from './money.ts';
import { readPromises } from './promises.ts';
import { askStageOf, mayUse, readSettings, wordOf } from './settings.ts';

export interface AskParams {
  readonly params: { readonly askId: string };
}

const UNKEPT = ['name', 'note', 'next_step'];

export interface AskWork {
  readonly row: AskRow;
  readonly campaignId: string | null;
  readonly closedOn: string | null;
}

/** Every ask, or one party's, described and with what has come in for it. */
export async function readAsks(
  deps: FundraisingDependencies,
  tx: Tx,
  settings: FundraisingSettings,
  only: { readonly id?: string; readonly party?: string } = {},
): Promise<AskWork[]> {
  const db = fundraisingDb(tx);
  const today = await deps.today(tx);
  let query = db.selectFrom('fundraising.ask as k');
  if (only.id !== undefined) query = query.where('k.id', '=', only.id);
  if (only.party !== undefined) query = query.where('k.party_id', '=', only.party);
  const rows = await query
    .leftJoin(
      db
        .selectFrom('fundraising.gift as g')
        // A gift against a pledge that came of the ask counts for it too.
        .leftJoin('fundraising.promise as p', 'p.id', 'g.promise_id')
        .select((eb) => [
          eb.fn.coalesce('g.ask_id', 'p.ask_id').as('ask_id'),
          eb.fn.sum<string>('g.amount_minor').as('received'),
        ])
        .where('g.status', '=', 'recorded')
        .groupBy((eb) => eb.fn.coalesce('g.ask_id', 'p.ask_id'))
        .as('g'),
      'g.ask_id',
      'k.id',
    )
    .select((eb) => [
      'k.id',
      'k.name',
      'k.party_id',
      'k.kind_key',
      'k.stage_key',
      eb.cast<string>('k.stage_since', 'text').as('stage_since'),
      'k.amount_minor',
      'k.currency',
      'k.likelihood',
      eb.cast<string | null>('k.decision_on', 'text').as('decision_on'),
      'k.owner_id',
      'k.next_step',
      eb.cast<string | null>('k.next_on', 'text').as('next_on'),
      'k.campaign_id',
      eb.cast<string | null>('k.closed_on', 'text').as('closed_on'),
      'g.received',
    ])
    .execute();
  const parties = await deps.supporters(
    tx,
    rows.map((row) => row.party_id),
  );
  const staff = await deps.memberNames(tx, [...new Set(rows.map((row) => row.owner_id))]);
  return rows.map((row) => ({
    campaignId: row.campaign_id,
    closedOn: row.closed_on,
    row: {
      id: row.id,
      name: row.name,
      party: supporterOf(parties, row.party_id),
      kind: wordOf(settings, 'askKinds', row.kind_key),
      stage: askStageOf(settings, row.stage_key),
      stageSince: row.stage_since,
      amountMinor: row.amount_minor === null ? null : Number(row.amount_minor),
      currency: currencyOf(row.currency),
      likelihood: row.likelihood,
      decisionOn: row.decision_on,
      owner: staffOf(staff, row.owner_id),
      nextStep: row.next_step,
      nextOn: row.next_on,
      late:
        row.closed_on === null &&
        ((row.next_on !== null && row.next_on < today) ||
          (row.decision_on !== null && row.decision_on < today)),
      receivedMinor: Number(row.received ?? 0),
    },
  }));
}

/** The day something next happens on an ask. */
const nextDay = ({ row }: AskWork): string =>
  [row.nextOn, row.decisionOn].filter((on) => on !== null).toSorted()[0] ?? '9999';

/** The open asks by stage, in the organisation's own order and currency. */
export function stageTotals(
  settings: FundraisingSettings,
  asks: readonly AskWork[],
  base: string,
): StageTotal[] {
  return settings.words.askStages.flatMap(({ key, label, outcome, archived }) => {
    if (outcome !== 'open') return [];
    const own = asks.filter(
      ({ row, closedOn }) => closedOn === null && row.stage.key === key && row.currency === base,
    );
    if (archived && own.length === 0) return [];
    return [
      {
        stage: { key, label },
        asks: own.length,
        amountMinor: own.reduce((sum, { row }) => sum + (row.amountMinor ?? 0), 0),
        likelyMinor: own.reduce(
          (sum, { row }) => sum + likelyOf(row.amountMinor, row.likelihood),
          0,
        ),
      },
    ];
  });
}

export function askHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, fundraisingRefusals);

  async function listAsks({ tx, context, input }: Args<{ query: AskFilter }>): Promise<AskList> {
    const { q, show, kind, stage, owner, party, campaign, page } = input.query;
    const settings = await readSettings(tx);
    const { base } = await readTenant(tx);
    const soon = daysAfter(await deps.today(tx), settings.warnDays);
    const all = await readAsks(deps, tx, settings, party === undefined ? {} : { party });
    const found = all
      .filter(({ row, closedOn, campaignId }) => {
        if (kind !== '' && row.kind.key !== kind) return false;
        if (stage !== '' && row.stage.key !== stage) return false;
        if (owner !== undefined && row.owner.membershipId !== owner) return false;
        if (campaign !== undefined && campaignId !== campaign) return false;
        if (q !== '' && !matches(q, row.name, row.party.name)) return false;
        const open = closedOn === null;
        if (show === 'open') return open;
        if (show === 'mine') return open && row.owner.membershipId === context.membership.id;
        if (show === 'late') return row.late;
        if (show === 'soon') return open && row.decisionOn !== null && row.decisionOn <= soon;
        return show === 'all' || row.stage.outcome === show;
      })
      .toSorted(
        (a, b) =>
          // Open ones by what happens next; closed ones latest first.
          Number(a.closedOn !== null) - Number(b.closedOn !== null) ||
          (a.closedOn === null || b.closedOn === null
            ? nextDay(a).localeCompare(nextDay(b))
            : b.closedOn.localeCompare(a.closedOn)) ||
          a.row.name.localeCompare(b.row.name, LANGUAGE) ||
          a.row.id.localeCompare(b.row.id),
      );
    const { rows, page: shown } = pageOf(found, page, ASKS_PAGE_SIZE);
    return {
      asks: rows.map(({ row }) => row),
      total: found.length,
      page: shown,
      pageSize: ASKS_PAGE_SIZE,
      stages: stageTotals(settings, found, base),
      currency: base,
    };
  }

  async function readAsk(tx: Tx, askId: string): Promise<Ask> {
    const settings = await readSettings(tx);
    const [work] = await readAsks(deps, tx, settings, { id: askId });
    if (work === undefined) throw deps.notFound();
    const db = fundraisingDb(tx);
    const row = await db
      .selectFrom('fundraising.ask')
      .select(['campaign_id', 'fund_id', 'note', 'created_at', 'updated_at', 'created_by'])
      .where('id', '=', askId)
      .executeTakeFirstOrThrow();
    const { gifts } = await db
      .selectFrom('fundraising.gift')
      .select((eb) => eb.fn.countAll<string>().as('gifts'))
      .where('ask_id', '=', askId)
      .where('status', '=', 'recorded')
      .executeTakeFirstOrThrow();
    const promises = (
      await readPromises(tx, await deps.today(tx), settings.lateDays, {
        donor: work.row.party.id,
      })
    ).filter((promise) => promise.askId === askId);
    return {
      ...work.row,
      campaign: namedOf(await campaignNames(tx, [row.campaign_id]), row.campaign_id),
      fund: namedOf(await fundNames(deps, tx, [row.fund_id]), row.fund_id),
      note: row.note,
      gifts: Number(gifts),
      promises: promises.map(({ id, currency, facts }) => ({
        id,
        name: promiseName({
          amountMinor: facts.amountMinor,
          currency: currencyOf(currency),
          frequency: facts.frequency,
        }),
      })),
      counted: Number(gifts) > 0 || promises.length > 0,
      closedOn: work.closedOn,
      createdBy: staffOf(await deps.memberNames(tx, [row.created_by]), row.created_by),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  const getAsk = ({ tx, input }: Args<AskParams>): Promise<Ask> => readAsk(tx, input.params.askId);

  const values = (body: AskInput) => ({
    party_id: body.partyId,
    name: body.name,
    kind_key: body.kindKey,
    stage_key: body.stageKey,
    amount_minor: body.amountMinor,
    currency: body.currency,
    likelihood: body.likelihood,
    decision_on: body.decisionOn,
    owner_id: body.ownerId,
    next_step: body.nextStep,
    next_on: body.nextOn,
    campaign_id: body.campaignId,
    fund_id: body.fundId,
    note: body.note,
  });

  interface Had {
    readonly party_id: string;
    readonly kind_key: string;
    readonly stage_key: string;
    readonly stage_since: string;
    readonly closed_on: string | null;
    readonly currency: string;
    readonly owner_id: string;
    readonly campaign_id: string | null;
    readonly fund_id: string | null;
  }

  async function check(
    tx: Tx,
    settings: FundraisingSettings,
    body: AskInput,
    had: Had | null,
  ): Promise<void> {
    if (!mayUse(settings, 'askKinds', body.kindKey, had?.kind_key)) {
      throw field('kindKey', fundraisingMessages.kind);
    }
    if (!mayUse(settings, 'askStages', body.stageKey, had?.stage_key)) {
      throw field('stageKey', fundraisingMessages.stage);
    }
    if (
      body.partyId !== had?.party_id &&
      !(await deps.supporters(tx, [body.partyId])).has(body.partyId)
    ) {
      throw field('partyId', fundraisingMessages.donor);
    }
    if (body.ownerId !== had?.owner_id && !(await deps.staff(tx)).includes(body.ownerId)) {
      throw field('ownerId', fundraisingMessages.lead);
    }
    await checkMoney(deps, tx, body, had);
  }

  /** When it reached its stage, and when that ended it. */
  async function staged(tx: Tx, settings: FundraisingSettings, stageKey: string, had: Had | null) {
    if (had?.stage_key === stageKey) {
      return { stage_since: had.stage_since, closed_on: had.closed_on };
    }
    const today = await deps.today(tx);
    const open = askStageOf(settings, stageKey).outcome === 'open';
    return { stage_since: today, closed_on: open ? null : today };
  }

  async function createAsk({
    tx,
    context,
    input: { body },
  }: Args<{ body: AskInput }>): Promise<Ask> {
    const settings = await readSettings(tx);
    await check(tx, settings, body, null);
    const row = { ...values(body), ...(await staged(tx, settings, body.stageKey, null)) };
    const { id } = await fundraisingDb(tx)
      .insertInto('fundraising.ask')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...row,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'fundraising.ask.created',
      entityId: id,
      changes: changesBetween('fundraising.ask', {}, row, UNKEPT),
    });
    return readAsk(tx, id);
  }

  async function locked(tx: Tx, askId: string) {
    const row = await fundraisingDb(tx)
      .selectFrom('fundraising.ask')
      .select((eb) => [
        'party_id',
        'name',
        'kind_key',
        'stage_key',
        eb.cast<string>('stage_since', 'text').as('stage_since'),
        'amount_minor',
        'currency',
        'likelihood',
        eb.cast<string | null>('decision_on', 'text').as('decision_on'),
        'owner_id',
        'next_step',
        eb.cast<string | null>('next_on', 'text').as('next_on'),
        'campaign_id',
        'fund_id',
        'note',
        eb.cast<string | null>('closed_on', 'text').as('closed_on'),
      ])
      .where('id', '=', askId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function write(
    { tx, context }: { tx: Tx; context: FundraisingContext },
    askId: string,
    before: Awaited<ReturnType<typeof locked>>,
    after: Partial<ReturnType<typeof values>> & {
      stage_since: string;
      closed_on: string | null;
    },
    action: 'fundraising.ask.changed' | 'fundraising.ask.moved',
  ): Promise<Ask> {
    const changes = changesBetween('fundraising.ask', before, after, UNKEPT);
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        fundraisingDb(tx)
          .updateTable('fundraising.ask')
          .set({ ...onlyChanged(before, after), updated_by: context.membership.id })
          .where('id', '=', askId)
          .execute(),
      );
      await context.audit.record({ action, entityId: askId, changes });
    }
    return readAsk(tx, askId);
  }

  async function updateAsk({
    tx,
    context,
    input: { params, body },
  }: Args<AskParams & { body: AskInput }>): Promise<Ask> {
    const { askId } = params;
    const before = await locked(tx, askId);
    const settings = await readSettings(tx);
    await check(tx, settings, body, before);
    if (body.currency !== before.currency && (await readAsk(tx, askId)).counted) {
      throw deps.refuse(409, fundraisingRefusals.askGifts);
    }
    return write(
      { tx, context },
      askId,
      before,
      { ...values(body), ...(await staged(tx, settings, body.stageKey, before)) },
      'fundraising.ask.changed',
    );
  }

  /** Moving an ask gives it the new stage's usual likelihood, which a person can then change. */
  async function moveAsk({
    tx,
    context,
    input: { params, body },
  }: Args<AskParams & { body: MoveAsk }>): Promise<Ask> {
    const { askId } = params;
    const before = await locked(tx, askId);
    const settings = await readSettings(tx);
    if (!mayUse(settings, 'askStages', body.stageKey, before.stage_key)) {
      throw field('stageKey', fundraisingMessages.stage);
    }
    if (body.stageKey === before.stage_key) return readAsk(tx, askId);
    const stage = settings.words.askStages.find(({ key }) => key === body.stageKey);
    return write(
      { tx, context },
      askId,
      before,
      {
        stage_key: body.stageKey,
        likelihood: stage?.likelihood ?? before.likelihood,
        ...(await staged(tx, settings, body.stageKey, before)),
      },
      'fundraising.ask.moved',
    );
  }

  return { listAsks, getAsk, readAsk, createAsk, updateAsk, moveAsk };
}
