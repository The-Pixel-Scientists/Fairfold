// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Campaigns and the appeals inside them. What each has raised is added up
// from its gifts by the database each time it is read, and a campaign
// counts its appeals' gifts with its own.

import { withholdsNames, type OutsideCaller } from '@pixel-scientists/domain/api';
import { currencyOf, LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  CAMPAIGNS_PAGE_SIZE,
  fundraisingMessages,
  fundraisingRefusals,
  monthsBetween,
  type Campaign,
  type CampaignFilter,
  type CampaignInput,
  type CampaignList,
  type CampaignRow,
  type CloseCampaign,
} from '../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  fundraisingDb,
  iso,
  isoOrNull,
  matches,
  pageOf,
  present,
  readTenant,
  refusing,
  staffOf,
  type Args,
  type FundraisingContext,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';
import { fundNames, namedOf } from './gifts.ts';
import { isLive, readPromises, type PromiseWork } from './promises.ts';
import { mayUse, readSettings, wordOf } from './settings.ts';

export interface CampaignParams {
  readonly params: { readonly campaignId: string };
}

const UNKEPT = ['summary', 'close_note'];

/** Months shown on a campaign that has no first day, or a long one. */
const MOST_MONTHS = 24;

/** Every campaign with what it raised, its appeals' gifts counted in. */
export async function readCampaigns(
  deps: FundraisingDependencies,
  tx: Tx,
  /** Every promise, where the caller has read them already. */
  promises?: readonly PromiseWork[],
): Promise<{ row: CampaignRow; leadId: string | null }[]> {
  const db = fundraisingDb(tx);
  const settings = await readSettings(tx);
  const today = await deps.today(tx);
  const rows = await db
    .selectFrom('fundraising.campaign')
    .select((eb) => [
      'id',
      'parent_id',
      'name',
      'kind_key',
      eb.cast<string | null>('starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('ends_on', 'text').as('ends_on'),
      'target_minor',
      'currency',
      'lead_id',
      'closed_at',
      'created_at',
    ])
    .execute();
  // A gift counts under the campaign it names and under that one's parent.
  const raised = await db
    .selectFrom('fundraising.gift as g')
    .innerJoin('fundraising.campaign as own', 'own.id', 'g.campaign_id')
    .innerJoin('fundraising.campaign as c', (join) =>
      join.on((eb) =>
        eb.or([eb('c.id', '=', eb.ref('own.id')), eb('c.id', '=', eb.ref('own.parent_id'))]),
      ),
    )
    .select((eb) => [
      'c.id',
      eb.fn.sum<string>('g.amount_minor').as('raised'),
      eb.fn.countAll<string>().as('gifts'),
      eb.fn.count<string>('g.donor_party_id').distinct().as('donors'),
    ])
    .where('g.status', '=', 'recorded')
    .groupBy('c.id')
    .execute();
  const figures = new Map(raised.map((row) => [row.id, row]));
  const pledged = new Map<string, number>();
  for (const work of promises ?? (await readPromises(tx, today, settings.lateDays))) {
    // What a regular gift will come to has no end to it, so only a pledge is counted.
    if (work.campaignId === null || work.facts.kind !== 'pledge' || !isLive(work)) continue;
    const left = Math.max(
      0,
      work.facts.amountMinor - work.facts.receivedMinor - work.facts.waivedMinor,
    );
    const parent = rows.find(({ id }) => id === work.campaignId)?.parent_id;
    for (const id of present([work.campaignId, parent])) {
      pledged.set(id, (pledged.get(id) ?? 0) + left);
    }
  }
  const names = await deps.memberNames(tx, present(rows.map((row) => row.lead_id)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return rows
    .toSorted(
      (a, b) =>
        (b.starts_on ?? iso(b.created_at)).localeCompare(a.starts_on ?? iso(a.created_at)) ||
        a.name.localeCompare(b.name, LANGUAGE),
    )
    .map((row) => {
      const parent = row.parent_id === null ? undefined : byId.get(row.parent_id);
      const found = figures.get(row.id);
      return {
        leadId: row.lead_id,
        row: {
          id: row.id,
          name: row.name,
          parent: parent === undefined ? null : { id: parent.id, name: parent.name },
          kind: wordOf(settings, 'campaignKinds', row.kind_key),
          startsOn: row.starts_on,
          endsOn: row.ends_on,
          currency: currencyOf(row.currency),
          targetMinor: row.target_minor === null ? null : Number(row.target_minor),
          raisedMinor: Number(found?.raised ?? 0),
          promisedMinor: pledged.get(row.id) ?? 0,
          gifts: Number(found?.gifts ?? 0),
          donors: Number(found?.donors ?? 0),
          lead: row.lead_id === null ? null : staffOf(names, row.lead_id),
          appeals: rows.filter(({ parent_id: id }) => id === row.id).length,
          over: row.closed_at === null && row.ends_on !== null && row.ends_on < today,
          closedAt: isoOrNull(row.closed_at),
        },
      };
    });
}

export function campaignHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, fundraisingRefusals);

  async function listCampaigns({
    tx,
    context,
    input,
  }: Args<{ query: CampaignFilter }> & {
    readonly context: { readonly session: OutsideCaller };
  }): Promise<CampaignList> {
    const { q, show, kind, page } = input.query;
    const all = await readCampaigns(deps, tx);
    const found = all.filter(({ row, leadId }) => {
      if (kind !== '' && row.kind.key !== kind) return false;
      if (q !== '' && !matches(q, row.name, row.parent?.name)) return false;
      if (show === 'open') return row.closedAt === null;
      if (show === 'mine') return row.closedAt === null && leadId === context.membership.id;
      if (show === 'over') return row.over;
      return show === 'all' || row.closedAt !== null;
    });
    const ids = new Set(found.map(({ row }) => row.id));
    // Each campaign, then its appeals; an appeal whose campaign was not found stands alone.
    const ordered = found
      .filter(({ row }) => row.parent === null || !ids.has(row.parent.id))
      .flatMap(({ row }) => [
        row,
        ...found.flatMap((child) => (child.row.parent?.id === row.id ? [child.row] : [])),
      ]);
    const { rows, page: shown } = pageOf(ordered, page, CAMPAIGNS_PAGE_SIZE);
    const nameless = withholdsNames(context.session);
    return {
      campaigns: rows.map((row) =>
        nameless && row.lead !== null ? { ...row, lead: { ...row.lead, name: null } } : row,
      ),
      total: ordered.length,
      page: shown,
      pageSize: CAMPAIGNS_PAGE_SIZE,
    };
  }

  /** The campaign and its appeals, by id. */
  const family = async (tx: Tx, campaignId: string): Promise<string[]> => {
    const rows = await fundraisingDb(tx)
      .selectFrom('fundraising.campaign')
      .select('id')
      .where((eb) => eb.or([eb('id', '=', campaignId), eb('parent_id', '=', campaignId)]))
      .execute();
    return rows.map(({ id }) => id);
  };

  /** Whether money is recorded, promised or asked for under it, which fixes its currency. */
  async function isCounted(tx: Tx, campaignId: string): Promise<boolean> {
    const db = fundraisingDb(tx);
    for (const table of [
      'fundraising.gift',
      'fundraising.promise',
      'fundraising.legacy',
      'fundraising.ask',
    ] as const) {
      const row = await db
        .selectFrom(table)
        .select('id')
        .where('campaign_id', '=', campaignId)
        .limit(1)
        .executeTakeFirst();
      if (row !== undefined) return true;
    }
    return false;
  }

  async function readCampaign(tx: Tx, campaignId: string): Promise<Campaign> {
    const all = await readCampaigns(deps, tx);
    const found = all.find(({ row }) => row.id === campaignId)?.row;
    if (found === undefined) throw deps.notFound();
    const db = fundraisingDb(tx);
    const row = await db
      .selectFrom('fundraising.campaign')
      .select(['summary', 'fund_id', 'close_note', 'created_at', 'updated_at', 'created_by'])
      .where('id', '=', campaignId)
      .executeTakeFirstOrThrow();
    const ids = await family(tx, campaignId);
    const months = await db
      .selectFrom('fundraising.gift')
      .select((eb) => [
        eb.fn<string>('left', [eb.cast<string>('received_on', 'text'), eb.val(7)]).as('month'),
        eb.fn.sum<string>('amount_minor').as('amount'),
      ])
      .where('campaign_id', 'in', ids)
      .where('status', '=', 'recorded')
      .groupBy('month')
      .orderBy('month')
      .execute();
    const by = new Map(months.map(({ month, amount }) => [month, Number(amount)]));
    const [first, last] = [months[0]?.month, months.at(-1)?.month];
    const asks = await db
      .selectFrom('fundraising.ask')
      .select((eb) => [
        eb.fn.countAll<string>().as('asks'),
        eb.fn.sum<string | null>('amount_minor').as('amount'),
      ])
      .where('campaign_id', 'in', ids)
      .where('closed_on', 'is', null)
      .executeTakeFirstOrThrow();
    return {
      ...found,
      summary: row.summary,
      fund: namedOf(await fundNames(deps, tx, [row.fund_id]), row.fund_id),
      closeNote: row.close_note,
      children: all.flatMap((child) => (child.row.parent?.id === campaignId ? [child.row] : [])),
      months:
        first === undefined || last === undefined
          ? []
          : monthsBetween(`${first}-01`, `${last}-01`)
              .slice(-MOST_MONTHS)
              .map((month) => ({ month, amountMinor: by.get(month) ?? 0 })),
      asksOpen: Number(asks.asks),
      asksMinor: Number(asks.amount ?? 0),
      counted: await isCounted(tx, campaignId),
      createdBy: staffOf(await deps.memberNames(tx, [row.created_by]), row.created_by),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  const getCampaign = ({ tx, input }: Args<CampaignParams>): Promise<Campaign> =>
    readCampaign(tx, input.params.campaignId);

  const values = (body: CampaignInput) => ({
    parent_id: body.parentId,
    name: body.name,
    kind_key: body.kindKey,
    summary: body.summary,
    starts_on: body.startsOn,
    ends_on: body.endsOn,
    target_minor: body.targetMinor,
    currency: body.currency,
    fund_id: body.fundId,
    lead_id: body.leadId,
  });

  interface Had {
    readonly kind_key: string;
    readonly currency: string;
    readonly fund_id: string | null;
    readonly lead_id: string | null;
  }

  async function check(tx: Tx, body: CampaignInput, had: Had | null): Promise<void> {
    if (!mayUse(await readSettings(tx), 'campaignKinds', body.kindKey, had?.kind_key)) {
      throw field('kindKey', fundraisingMessages.kind);
    }
    if (
      body.currency !== had?.currency &&
      !(await readTenant(tx)).currencies.includes(body.currency)
    ) {
      throw field('currency', fundraisingMessages.currency);
    }
    if (body.parentId !== null) {
      const parent = await fundraisingDb(tx)
        .selectFrom('fundraising.campaign')
        .select(['parent_id', 'currency'])
        .where('id', '=', body.parentId)
        .executeTakeFirst();
      if (parent?.parent_id !== null || parent.currency !== body.currency) {
        throw field('parentId', fundraisingMessages.parent);
      }
    }
    if (body.fundId !== null && body.fundId !== had?.fund_id) {
      if (!(await deps.funds(tx)).some(({ id }) => id === body.fundId)) {
        throw field('fundId', fundraisingMessages.fund);
      }
    }
    if (
      body.leadId !== null &&
      body.leadId !== had?.lead_id &&
      !(await deps.staff(tx)).includes(body.leadId)
    ) {
      throw field('leadId', fundraisingMessages.lead);
    }
  }

  async function createCampaign({
    tx,
    context,
    input: { body },
  }: Args<{ body: CampaignInput }>): Promise<Campaign> {
    await check(tx, body, null);
    const row = values(body);
    const { id } = await refused(() =>
      fundraisingDb(tx)
        .insertInto('fundraising.campaign')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...row,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'fundraising.campaign.created',
      entityId: id,
      changes: changesBetween('fundraising.campaign', {}, row, UNKEPT),
    });
    return readCampaign(tx, id);
  }

  async function locked(tx: Tx, campaignId: string) {
    const row = await fundraisingDb(tx)
      .selectFrom('fundraising.campaign')
      .select((eb) => [
        'parent_id',
        'name',
        'kind_key',
        'summary',
        eb.cast<string | null>('starts_on', 'text').as('starts_on'),
        eb.cast<string | null>('ends_on', 'text').as('ends_on'),
        'target_minor',
        'currency',
        'fund_id',
        'lead_id',
        'closed_at',
      ])
      .where('id', '=', campaignId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function updateCampaign({
    tx,
    context,
    input: { params, body },
  }: Args<CampaignParams & { body: CampaignInput }>): Promise<Campaign> {
    const { campaignId } = params;
    const before = await locked(tx, campaignId);
    if (before.closed_at !== null) throw deps.refuse(409, fundraisingRefusals.campaignClosed);
    await check(tx, body, before);
    if (body.parentId === campaignId) throw field('parentId', fundraisingMessages.parent);
    if (
      body.currency !== before.currency &&
      ((await isCounted(tx, campaignId)) || (await family(tx, campaignId)).length > 1)
    ) {
      throw deps.refuse(409, fundraisingRefusals.campaignCurrency);
    }
    const after = values(body);
    const changes = changesBetween('fundraising.campaign', before, after, UNKEPT);
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        fundraisingDb(tx)
          .updateTable('fundraising.campaign')
          .set({ ...after, updated_by: context.membership.id })
          .where('id', '=', campaignId)
          .execute(),
      );
      await context.audit.record({
        action: 'fundraising.campaign.changed',
        entityId: campaignId,
        changes,
      });
    }
    return readCampaign(tx, campaignId);
  }

  async function close(
    { tx, context }: { tx: Tx; context: FundraisingContext },
    campaignId: string,
    note: string | null,
  ): Promise<Campaign> {
    await fundraisingDb(tx)
      .updateTable('fundraising.campaign')
      .set((eb) => ({
        closed_at: note === null ? null : eb.fn<Date>('now', []),
        closed_by: note === null ? null : context.membership.id,
        ...(note === null ? {} : { close_note: note }),
        updated_by: context.membership.id,
      }))
      .where('id', '=', campaignId)
      .execute();
    await context.audit.record({
      action: note === null ? 'fundraising.campaign.reopened' : 'fundraising.campaign.closed',
      entityId: campaignId,
    });
    return readCampaign(tx, campaignId);
  }

  async function closeCampaign({
    tx,
    context,
    input: { params, body },
  }: Args<CampaignParams & { body: CloseCampaign }>): Promise<Campaign> {
    const { campaignId } = params;
    const before = await locked(tx, campaignId);
    if (before.closed_at !== null) throw deps.refuse(409, fundraisingRefusals.campaignClosed);
    const appeal = await fundraisingDb(tx)
      .selectFrom('fundraising.campaign')
      .select('id')
      .where('parent_id', '=', campaignId)
      .where('closed_at', 'is', null)
      .limit(1)
      .executeTakeFirst();
    if (appeal !== undefined) throw deps.refuse(409, fundraisingRefusals.campaignAppeals);
    return close({ tx, context }, campaignId, body.note);
  }

  async function reopenCampaign({
    tx,
    context,
    input: { params },
  }: Args<CampaignParams>): Promise<Campaign> {
    const before = await locked(tx, params.campaignId);
    if (before.closed_at === null) throw deps.refuse(409, fundraisingRefusals.campaignOpen);
    return close({ tx, context }, params.campaignId, null);
  }

  return {
    listCampaigns,
    getCampaign,
    readCampaign,
    createCampaign,
    updateCampaign,
    closeCampaign,
    reopenCampaign,
  };
}
