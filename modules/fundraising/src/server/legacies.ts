// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gifts in wills. Money that comes in is recorded as a gift against the
// legacy, and what is still to come is the estimate less that.

import { currencyOf } from '@pixel-scientists/domain/platform';

import {
  fundraisingMessages,
  fundraisingRefusals,
  LEGACIES_PAGE_SIZE,
  type FundraisingSettings,
  type Legacy,
  type LegacyFilter,
  type LegacyInput,
  type LegacyList,
  type LegacyRow,
  type LegacyShare,
} from '../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  fundraisingDb,
  iso,
  matches,
  onlyChanged,
  pageOf,
  present,
  refusing,
  staffOf,
  supporterOf,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';
import { campaignNames, fundNames, namedOf } from './gifts.ts';
import { checkMoney } from './money.ts';
import { sums } from './promises.ts';
import { legacyStageOf, mayUse, readSettings } from './settings.ts';

export interface LegacyParams {
  readonly params: { readonly legacyId: string };
}

const UNKEPT = ['estate_name', 'note'];

/** Every legacy, or one donor's, with what has come in from it. */
export async function readLegacies(
  deps: FundraisingDependencies,
  tx: Tx,
  settings: FundraisingSettings,
  only: { readonly id?: string; readonly donor?: string } = {},
): Promise<LegacyRow[]> {
  const db = fundraisingDb(tx);
  const today = await deps.today(tx);
  let query = db.selectFrom('fundraising.legacy as l');
  if (only.id !== undefined) query = query.where('l.id', '=', only.id);
  if (only.donor !== undefined) query = query.where('l.donor_party_id', '=', only.donor);
  const rows = await query
    .leftJoin(
      db
        .selectFrom('fundraising.gift')
        .select((eb) => ['legacy_id', eb.fn.sum<string>('amount_minor').as('received')])
        .where('status', '=', 'recorded')
        .where('legacy_id', 'is not', null)
        .groupBy('legacy_id')
        .as('g'),
      'g.legacy_id',
      'l.id',
    )
    .select((eb) => [
      'l.id',
      'l.estate_name',
      'l.donor_party_id',
      'l.contact_party_id',
      'l.share',
      'l.stage_key',
      eb.cast<string>('l.told_on', 'text').as('told_on'),
      'l.estimate_minor',
      'l.currency',
      eb.cast<string | null>('l.expected_on', 'text').as('expected_on'),
      'g.received',
    ])
    .execute();
  const names = await deps.supporters(
    tx,
    present(rows.flatMap((row) => [row.donor_party_id, row.contact_party_id])),
  );
  const named = (id: string | null) => (id === null ? null : supporterOf(names, id));
  return rows.map((row) => {
    const stage = legacyStageOf(settings, row.stage_key);
    return {
      id: row.id,
      estateName: row.estate_name,
      donor: named(row.donor_party_id),
      contact: named(row.contact_party_id),
      share: row.share as LegacyShare,
      stage,
      toldOn: row.told_on,
      estimateMinor: row.estimate_minor === null ? null : Number(row.estimate_minor),
      currency: currencyOf(row.currency),
      receivedMinor: Number(row.received ?? 0),
      expectedOn: row.expected_on,
      late: stage.outcome === 'open' && row.expected_on !== null && row.expected_on < today,
    };
  });
}

/** What an open legacy is thought to have left to pay. */
export const toCome = ({ stage, estimateMinor, receivedMinor }: LegacyRow): number =>
  stage.outcome === 'open' ? Math.max(0, (estimateMinor ?? 0) - receivedMinor) : 0;

export function legacyHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, fundraisingRefusals);

  async function listLegacies({ tx, input }: Args<{ query: LegacyFilter }>): Promise<LegacyList> {
    const { q, show, stage, donor, page } = input.query;
    const settings = await readSettings(tx);
    const all = await readLegacies(deps, tx, settings, donor === undefined ? {} : { donor });
    const found = all
      .filter((row) => {
        if (stage !== '' && row.stage.key !== stage) return false;
        if (q !== '' && !matches(q, row.estateName, row.donor?.name, row.contact?.name)) {
          return false;
        }
        if (show === 'late') return row.late;
        return show === 'all' || (row.stage.outcome === 'open') === (show === 'open');
      })
      .toSorted(
        (a, b) =>
          (a.expectedOn ?? '9999').localeCompare(b.expectedOn ?? '9999') ||
          b.toldOn.localeCompare(a.toldOn) ||
          a.id.localeCompare(b.id),
      );
    const { rows, page: shown } = pageOf(found, page, LEGACIES_PAGE_SIZE);
    return {
      legacies: rows,
      total: found.length,
      page: shown,
      pageSize: LEGACIES_PAGE_SIZE,
      toCome: sums(found.map((row) => [row.currency, toCome(row)] as const)),
    };
  }

  async function readLegacy(tx: Tx, legacyId: string): Promise<Legacy> {
    const [described] = await readLegacies(deps, tx, await readSettings(tx), { id: legacyId });
    if (described === undefined) throw deps.notFound();
    const db = fundraisingDb(tx);
    const row = await db
      .selectFrom('fundraising.legacy')
      .select((eb) => [
        'campaign_id',
        'fund_id',
        'note',
        eb.cast<string | null>('closed_on', 'text').as('closed_on'),
        'created_at',
        'updated_at',
        'created_by',
      ])
      .where('id', '=', legacyId)
      .executeTakeFirstOrThrow();
    const { gifts } = await db
      .selectFrom('fundraising.gift')
      .select((eb) => eb.fn.countAll<string>().as('gifts'))
      .where('legacy_id', '=', legacyId)
      .where('status', '=', 'recorded')
      .executeTakeFirstOrThrow();
    return {
      ...described,
      campaign: namedOf(await campaignNames(tx, [row.campaign_id]), row.campaign_id),
      fund: namedOf(await fundNames(deps, tx, [row.fund_id]), row.fund_id),
      note: row.note,
      gifts: Number(gifts),
      closedOn: row.closed_on,
      recordedBy: staffOf(await deps.memberNames(tx, [row.created_by]), row.created_by),
      recordedAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  const getLegacy = ({ tx, input }: Args<LegacyParams>): Promise<Legacy> =>
    readLegacy(tx, input.params.legacyId);

  const values = (body: LegacyInput) => ({
    estate_name: body.estateName,
    donor_party_id: body.donorId,
    contact_party_id: body.contactId,
    share: body.share,
    stage_key: body.stageKey,
    told_on: body.toldOn,
    estimate_minor: body.estimateMinor,
    currency: body.currency,
    expected_on: body.expectedOn,
    campaign_id: body.campaignId,
    fund_id: body.fundId,
    note: body.note,
  });

  interface Had {
    readonly donor_party_id: string | null;
    readonly contact_party_id: string | null;
    readonly stage_key: string;
    readonly currency: string;
    readonly campaign_id: string | null;
    readonly fund_id: string | null;
    readonly closed_on: string | null;
  }

  /** Checks the body, and says when the legacy closed: today, where its stage ends it now. */
  async function closing(tx: Tx, body: LegacyInput, had: Had | null): Promise<string | null> {
    const settings = await readSettings(tx);
    if (!mayUse(settings, 'legacyStages', body.stageKey, had?.stage_key)) {
      throw field('stageKey', fundraisingMessages.stage);
    }
    const today = await deps.today(tx);
    if (body.toldOn > today) throw field('toldOn', fundraisingMessages.toldOn);
    for (const [name, id, was] of [
      ['donorId', body.donorId, had?.donor_party_id],
      ['contactId', body.contactId, had?.contact_party_id],
    ] as const) {
      if (id !== null && id !== was && !(await deps.supporters(tx, [id])).has(id)) {
        throw field(name, fundraisingMessages.donor);
      }
    }
    await checkMoney(deps, tx, body, had);
    if (legacyStageOf(settings, body.stageKey).outcome === 'open') return null;
    return had?.closed_on ?? today;
  }

  async function createLegacy({
    tx,
    context,
    input: { body },
  }: Args<{ body: LegacyInput }>): Promise<Legacy> {
    const row = { ...values(body), closed_on: await closing(tx, body, null) };
    const { id } = await fundraisingDb(tx)
      .insertInto('fundraising.legacy')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...row,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'fundraising.legacy.created',
      entityId: id,
      ...(body.donorId === null ? {} : { subjectPartyId: body.donorId }),
      changes: changesBetween('fundraising.legacy', {}, row, UNKEPT),
    });
    return readLegacy(tx, id);
  }

  async function updateLegacy({
    tx,
    context,
    input: { params, body },
  }: Args<LegacyParams & { body: LegacyInput }>): Promise<Legacy> {
    const { legacyId } = params;
    const db = fundraisingDb(tx);
    const before = await db
      .selectFrom('fundraising.legacy')
      .select((eb) => [
        'estate_name',
        'donor_party_id',
        'contact_party_id',
        'share',
        'stage_key',
        eb.cast<string>('told_on', 'text').as('told_on'),
        'estimate_minor',
        'currency',
        eb.cast<string | null>('expected_on', 'text').as('expected_on'),
        'campaign_id',
        'fund_id',
        'note',
        eb.cast<string | null>('closed_on', 'text').as('closed_on'),
      ])
      .where('id', '=', legacyId)
      .forUpdate()
      .executeTakeFirst();
    if (before === undefined) throw deps.notFound();
    const after = { ...values(body), closed_on: await closing(tx, body, before) };
    if (body.currency !== before.currency) {
      const gift = await db
        .selectFrom('fundraising.gift')
        .select('id')
        .where('legacy_id', '=', legacyId)
        .limit(1)
        .executeTakeFirst();
      if (gift !== undefined) throw deps.refuse(409, fundraisingRefusals.legacyGifts);
    }
    const changes = changesBetween('fundraising.legacy', before, after, UNKEPT);
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        db
          .updateTable('fundraising.legacy')
          .set({ ...onlyChanged(before, after), updated_by: context.membership.id })
          .where('id', '=', legacyId)
          .execute(),
      );
      const subject = body.donorId ?? before.donor_party_id;
      await context.audit.record({
        action: 'fundraising.legacy.changed',
        entityId: legacyId,
        ...(subject === null ? {} : { subjectPartyId: subject }),
        changes,
      });
    }
    return readLegacy(tx, legacyId);
  }

  return { listLegacies, getLegacy, readLegacy, createLegacy, updateLegacy };
}
