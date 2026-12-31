// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gifts: money that came in. One recorded in error, paid back or bounced is
// taken out and stays on the record, and one that is on a Gift Aid claim
// keeps what HMRC was told. Lists are narrowed and paged by the database.

import { currencyOf, LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  basicRateOn,
  fundraisingMessages,
  fundraisingRefusals,
  GIFTS_PAGE_SIZE,
  incomingKinds,
  returnedKinds,
  MAX_LIST_ROWS,
  promiseName,
  taxOn,
  type Frequency,
  type FundraisingChoices,
  type Gift,
  type GiftFilter,
  type GiftInput,
  type GiftList,
  type GiftRow,
  type GiftSource,
  type Named,
  type PaymentPlatform,
  type VoidGift,
} from '../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  fundraisingDb,
  iso,
  isoOrNull,
  onlyChanged,
  pattern,
  oneAtATime,
  present,
  readTenant,
  refusing,
  shownPage,
  staffOf,
  supporterOf,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';
import { checkMoney } from './money.ts';
import { claimedByTheSite } from './payments/site-aid.ts';
import { mayUse, readSettings, wordOf } from './settings.ts';
import { smallClaimsOf } from './small-donations.ts';
import {
  claimBy,
  giftsStanding,
  readAidFacts,
  type AidFacts,
  type StandingQuery,
} from './standing.ts';
import { statusOf } from './thanking.ts';

export interface GiftParams {
  readonly params: { readonly giftId: string };
}

/** In words, so an audit event names the field and never its value. */
export const GIFT_UNKEPT = ['note', 'restriction'];

export const giftValues = (body: GiftInput) => ({
  donor_party_id: body.donorId,
  received_on: body.receivedOn,
  amount_minor: body.amountMinor,
  currency: body.currency,
  method_key: body.methodKey,
  reference: body.reference,
  campaign_id: body.campaignId,
  fund_id: body.fundId,
  restriction: body.restriction,
  promise_id: body.promiseId,
  legacy_id: body.legacyId,
  ask_id: body.askId,
  benefit_minor: body.benefitMinor,
  gift_aid_bar: body.giftAidBar,
  thanks_wanted: body.thanksWanted,
  note: body.note,
});

type GiftValues = ReturnType<typeof giftValues>;

/** Narrows a list of gifts to what someone asked for. */
const paymentGifts = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.payment')
    .select('gift_id')
    .where('gift_id', 'is not', null)
    .where('kind', 'in', [...incomingKinds]);

export function filtered(
  tx: Tx,
  facts: AidFacts,
  query: GiftFilter,
  found: readonly string[] | null,
): StandingQuery {
  let gifts = giftsStanding(tx, facts);
  const { show, aid, method, donor, campaign, fund, promise, legacy, ask, payment, from, to, q } =
    query;
  // Money that went back can be from a gift somebody has taken out by hand already.
  if (payment === undefined) {
    gifts = gifts.where('gift.status', '=', show === 'voided' ? 'voided' : 'recorded');
  }
  if (show === 'unthanked') {
    gifts = gifts
      .where('gift.thanks_wanted', '=', true)
      .where('gift.donor_party_id', 'is not', null)
      // Nobody writes to thank someone who left it in their will.
      .where('gift.legacy_id', 'is', null)
      .where('gift.thanked', '=', false);
  }
  if (show === 'unnamed') {
    // One recorded here without a donor, such as a collection tin, was meant to have none.
    gifts = gifts.where('gift.donor_party_id', 'is', null).where('gift.import_id', 'is not', null);
  }
  if (show === 'unfunded') gifts = gifts.where('gift.fund_id', 'is', null);
  if (show === 'restricted') gifts = gifts.where('gift.restriction', '<>', '');
  if (aid !== '') gifts = gifts.where('gift.standing', '=', aid);
  if (method !== '') gifts = gifts.where('gift.method_key', '=', method);
  if (donor !== undefined) gifts = gifts.where('gift.donor_party_id', '=', donor);
  if (campaign !== undefined) {
    // A campaign's gifts are those of its appeals too.
    gifts = gifts.where((eb) =>
      eb.or([
        eb('gift.campaign_id', '=', campaign),
        eb(
          'gift.campaign_id',
          'in',
          fundraisingDb(tx)
            .selectFrom('fundraising.campaign')
            .select('id')
            .where('parent_id', '=', campaign),
        ),
      ]),
    );
  }
  if (fund !== undefined) gifts = gifts.where('gift.fund_id', '=', fund);
  if (promise !== undefined) gifts = gifts.where('gift.promise_id', '=', promise);
  if (legacy !== undefined) gifts = gifts.where('gift.legacy_id', '=', legacy);
  if (ask !== undefined) gifts = gifts.where('gift.ask_id', '=', ask);
  if (payment !== undefined) {
    const db = fundraisingDb(tx);
    gifts = gifts.where((eb) => {
      const one = db
        .selectFrom('fundraising.payment as p')
        .select('p.id')
        .where('p.id', '=', payment)
        .whereRef('p.currency', '=', eb.ref('gift.currency'));
      const wentBack = one.where('p.kind', 'in', [...returnedKinds]);
      return eb.or([
        eb.and([
          eb('gift.status', '=', 'recorded'),
          eb('gift.deposit_id', 'is', null),
          eb.exists(one.whereRef('p.amount_minor', '=', eb.ref('gift.amount_minor'))),
          eb('gift.id', 'not in', paymentGifts(tx)),
        ]),
        eb.and([
          eb(
            'gift.id',
            'not in',
            db.selectFrom('fundraising.payment').select('gift_id').where('gift_id', 'is not', null),
          ),
          eb.exists(
            wentBack.where((p) =>
              p(p.cast<string>('p.taken_on', 'text'), '>=', eb.ref('gift.received_day')),
            ),
          ),
          eb.or([
            eb.and([
              eb('gift.status', '=', 'recorded'),
              eb.exists(
                wentBack.where((p) =>
                  p(p('p.amount_minor', '+', eb.ref('gift.amount_minor')), '>=', '0'),
                ),
              ),
            ]),
            eb.and([
              eb('gift.status', '=', 'voided'),
              eb('gift.void_reason', '<>', 'mistake'),
              eb.exists(
                wentBack.where((p) =>
                  p(p('p.amount_minor', '+', eb.ref('gift.amount_minor')), '=', '0'),
                ),
              ),
            ]),
          ]),
        ]),
      ]);
    });
  }
  if (from !== undefined) gifts = gifts.where('gift.received_day', '>=', from);
  if (to !== undefined) gifts = gifts.where('gift.received_day', '<=', to);
  if (q !== '' && found !== null) {
    const words = pattern(q);
    gifts = gifts.where((eb) =>
      eb.or([
        eb('gift.reference', '~*', words),
        eb('gift.restriction', '~*', words),
        ...(found.length === 0 ? [] : [eb('gift.donor_party_id', 'in', [...found])]),
      ]),
    );
  }
  return gifts;
}

const COLUMNS = [
  'gift.id',
  'gift.donor_party_id',
  'gift.received_day',
  'gift.amount_minor',
  'gift.currency',
  'gift.method_key',
  'gift.reference',
  'gift.campaign_id',
  'gift.fund_id',
  'gift.standing',
  'gift.legacy_id',
  'gift.thanks_wanted',
  'gift.thanked',
  'gift.void_reason',
] as const;

const listed = (query: StandingQuery) => query.select(COLUMNS);

type Listed = Awaited<ReturnType<ReturnType<typeof listed>['execute']>>[number];

/** The names of some campaigns, by id. */
export async function campaignNames(
  tx: Tx,
  ids: readonly (string | null)[],
): Promise<ReadonlyMap<string, Named>> {
  const wanted = present(ids);
  if (wanted.length === 0) return new Map();
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.campaign')
    .select(['id', 'name'])
    .where('id', 'in', wanted)
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}

/** What to call the estates some gifts came from, by the legacy's id. */
async function estateNames(
  tx: Tx,
  ids: readonly (string | null)[],
): Promise<ReadonlyMap<string, Named>> {
  const wanted = present(ids);
  if (wanted.length === 0) return new Map();
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.legacy')
    .select(['id', 'estate_name'])
    .where('id', 'in', wanted)
    .execute();
  return new Map(rows.map(({ id, estate_name: name }) => [id, { id, name: name }]));
}

/** The names of the funds some rows name; empty where none does. */
export async function fundNames(
  deps: FundraisingDependencies,
  tx: Tx,
  ids: readonly (string | null)[],
): Promise<ReadonlyMap<string, Named>> {
  if (present(ids).length === 0) return new Map();
  return new Map((await deps.funds(tx)).map(({ id, name }) => [id, { id, name }]));
}

/** An id's name, or null for none or for one the other tool no longer tells us about. */
export const namedOf = (names: ReadonlyMap<string, Named>, id: string | null): Named | null =>
  id === null ? null : (names.get(id) ?? null);

export async function describeGifts(
  deps: FundraisingDependencies,
  tx: Tx,
  rows: readonly Listed[],
): Promise<GiftRow[]> {
  if (rows.length === 0) return [];
  const settings = await readSettings(tx);
  const donors = await deps.supporters(tx, present(rows.map((row) => row.donor_party_id)));
  const campaigns = await campaignNames(
    tx,
    rows.map((row) => row.campaign_id),
  );
  const funds = await fundNames(
    deps,
    tx,
    rows.map((row) => row.fund_id),
  );
  const estates = await estateNames(
    tx,
    rows.map((row) => row.legacy_id),
  );
  return rows.map((row) => ({
    id: row.id,
    donor: row.donor_party_id === null ? null : supporterOf(donors, row.donor_party_id),
    estate: namedOf(estates, row.legacy_id),
    receivedOn: row.received_day,
    amountMinor: Number(row.amount_minor),
    currency: currencyOf(row.currency),
    method: wordOf(settings, 'methods', row.method_key),
    reference: row.reference,
    campaign: namedOf(campaigns, row.campaign_id),
    fund: namedOf(funds, row.fund_id),
    aid: row.standing,
    thanked:
      row.donor_party_id === null || row.legacy_id !== null || !row.thanks_wanted
        ? null
        : Boolean(row.thanked),
    voidReason: row.void_reason as GiftRow['voidReason'],
  }));
}

/** The latest gifts a query finds, described. */
export async function latestGifts(
  deps: FundraisingDependencies,
  tx: Tx,
  query: StandingQuery,
  limit: number,
  offset = 0,
): Promise<GiftRow[]> {
  const rows = await listed(query)
    .orderBy('gift.received_day', 'desc')
    .orderBy('gift.created_at', 'desc')
    .orderBy('gift.id')
    .limit(limit)
    .offset(offset)
    .execute();
  return describeGifts(deps, tx, rows);
}

export function giftHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, fundraisingRefusals);

  async function getFundraisingChoices({
    tx,
    context,
  }: Args<unknown>): Promise<FundraisingChoices> {
    const tenant = await readTenant(tx);
    const rows = await fundraisingDb(tx)
      .selectFrom('fundraising.campaign')
      .select(['id', 'name', 'parent_id', 'currency', 'fund_id'])
      .where('closed_at', 'is', null)
      .orderBy('name')
      .execute();
    const open = new Set(rows.map(({ id }) => id));
    const ordered = rows
      // An appeal whose campaign is closed stands on its own.
      .filter((row) => row.parent_id === null || !open.has(row.parent_id))
      .flatMap((row) => [row, ...rows.filter((child) => child.parent_id === row.id)]);
    const members = await deps.staff(tx);
    const names = await deps.memberNames(tx, members);
    return {
      campaigns: ordered.map((row) => ({
        id: row.id,
        name: row.name,
        parentId: row.parent_id,
        currency: currencyOf(row.currency),
        fundId: row.fund_id,
      })),
      funds: (await deps.funds(tx)).flatMap(({ id, name, open: use }) =>
        use ? [{ id, name }] : [],
      ),
      staff: members
        .map((id) => staffOf(names, id))
        .toSorted((a, b) => (a.name ?? '').localeCompare(b.name ?? '', LANGUAGE)),
      currencies: tenant.currencies.map(currencyOf),
      base: tenant.base,
      today: await deps.today(tx),
      mayAddPeople: deps.mayAddPeople(context),
      purposes: (await deps.purposes(tx)).flatMap(({ key, label, archived }) =>
        archived ? [] : [{ key, label }],
      ),
    };
  }

  async function listGifts({ tx, input }: Args<{ query: GiftFilter }>): Promise<GiftList> {
    const { query } = input;
    const facts = await readAidFacts(deps, tx);
    const found = query.q === '' ? null : await deps.search(tx, query.q);
    const gifts = filtered(tx, facts, query, found);
    const sums = await gifts
      .select((eb) => [
        'gift.currency',
        eb.fn.countAll<string>().as('gifts'),
        eb.fn.sum<string>('gift.amount_minor').as('amount'),
      ])
      .groupBy('gift.currency')
      .orderBy('gift.currency')
      .execute();
    const total = sums.reduce((sum, row) => sum + Number(row.gifts), 0);
    const pageSize = query.all === 'yes' ? MAX_LIST_ROWS : GIFTS_PAGE_SIZE;
    const page = shownPage(total, query.page, pageSize);
    return {
      gifts: await latestGifts(deps, tx, gifts, pageSize, (page - 1) * pageSize),
      total,
      page,
      pageSize,
      totals: sums.map((row) => ({
        currency: currencyOf(row.currency),
        amountMinor: Number(row.amount),
      })),
    };
  }

  /** What a gift came from, in the words of its own record. */
  async function sourceOf(
    tx: Tx,
    row: { promise_id: string | null; legacy_id: string | null; ask_id: string | null },
  ): Promise<GiftSource | null> {
    const db = fundraisingDb(tx);
    if (row.promise_id !== null) {
      const promise = await db
        .selectFrom('fundraising.promise')
        .select(['id', 'kind', 'amount_minor', 'currency', 'frequency'])
        .where('id', '=', row.promise_id)
        .executeTakeFirstOrThrow();
      return {
        kind: 'promise',
        id: promise.id,
        name: promiseName({
          amountMinor: Number(promise.amount_minor),
          currency: currencyOf(promise.currency),
          frequency: promise.frequency as Frequency | null,
        }),
      };
    }
    if (row.legacy_id !== null) {
      const legacy = await db
        .selectFrom('fundraising.legacy')
        .select(['id', 'estate_name'])
        .where('id', '=', row.legacy_id)
        .executeTakeFirstOrThrow();
      return { kind: 'legacy', id: legacy.id, name: legacy.estate_name };
    }
    if (row.ask_id === null) return null;
    const ask = await db
      .selectFrom('fundraising.ask')
      .select(['id', 'name'])
      .where('id', '=', row.ask_id)
      .executeTakeFirstOrThrow();
    return { kind: 'ask', ...ask };
  }

  async function readGift(tx: Tx, giftId: string): Promise<Gift> {
    const facts = await readAidFacts(deps, tx);
    const row = await giftsStanding(tx, facts)
      .selectAll('gift')
      .where('gift.id', '=', giftId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const [described] = await describeGifts(deps, tx, [row]);
    if (described === undefined) throw deps.notFound();
    const db = fundraisingDb(tx);
    const letters = await db
      .selectFrom('fundraising.letter_gift as t')
      .innerJoin('fundraising.letter as l', 'l.id', 't.letter_id')
      .select((eb) => [
        'l.id',
        'l.way',
        'l.status',
        'l.receipt_for',
        'l.created_at',
        eb.cast<string>('l.sent_on', 'text').as('sent_on'),
      ])
      .where('t.gift_id', '=', giftId)
      .orderBy('l.created_at', 'desc')
      .execute();
    const file =
      row.import_id === null
        ? null
        : await db
            .selectFrom('fundraising.gift_import')
            .select('file_name')
            .where('id', '=', row.import_id)
            .executeTakeFirst();
    const givenBack =
      row.given_back_claim_id === null
        ? null
        : await db
            .selectFrom('fundraising.claim')
            .select(['id', 'number'])
            .where('id', '=', row.given_back_claim_id)
            .executeTakeFirstOrThrow();
    const paid = await db
      .selectFrom('fundraising.payment as p')
      .leftJoin('fundraising.payment_source as s', 's.id', 'p.source_id')
      .select(['p.id', 'p.platform', 'p.external_id', 'p.fee_minor', 'p.deposit_id', 's.name'])
      .where('p.gift_id', '=', giftId)
      .where('p.kind', 'in', [...incomingKinds])
      .executeTakeFirst();
    const depositId = row.deposit_id ?? paid?.deposit_id ?? null;
    const deposit =
      depositId === null
        ? undefined
        : await db
            .selectFrom('fundraising.deposit')
            .select((eb) => [
              'id',
              eb.cast<string>('arrived_on', 'text').as('on'),
              eb('status', '=', 'coming').as('coming'),
            ])
            .where('id', '=', depositId)
            // One that failed took nothing to the bank.
            .where('status', '<>', 'failed')
            .executeTakeFirst();
    const { given_back_on: givenBackOn } = await db
      .selectFrom('fundraising.gift')
      .select((eb) => eb.cast<string | null>('given_back_on', 'text').as('given_back_on'))
      .where('id', '=', giftId)
      .executeTakeFirstOrThrow();
    const instead = await db
      .selectFrom('fundraising.gift')
      .select('id')
      .where('replaces_id', '=', giftId)
      .executeTakeFirst();
    const names = await deps.memberNames(tx, present([row.created_by, row.voided_by]));
    const small = await smallClaimsOf(tx, giftId);
    const claimable = !['none', 'small', 'barred', 'late', 'benefit'].includes(row.standing);
    return {
      ...described,
      restriction: row.restriction,
      source: await sourceOf(tx, row),
      benefitMinor: Number(row.benefit_minor),
      giftAidBar: row.gift_aid_bar as Gift['giftAidBar'],
      taxMinor: claimable
        ? taxOn(Number(row.amount_minor), basicRateOn(await deps.today(tx)))
        : null,
      claimBy:
        claimable && row.claim_id === null ? claimBy(row.received_day, facts.startMonth) : null,
      declarationId: row.declaration_id,
      claim:
        row.claim_id === null
          ? null
          : { id: row.claim_id, number: Number(row.claim_number), status: row.claim_status ?? '' },
      smallClaims: small.map(({ id, number, amountMinor }) => ({ id, number, amountMinor })),
      givenBack,
      thanksWanted: row.thanks_wanted,
      letters: letters.map((letter) => ({
        id: letter.id,
        way: letter.way,
        status: statusOf(letter),
        receipt: letter.receipt_for !== null,
        sentOn: letter.sent_on,
      })),
      note: row.note,
      importName: file?.file_name ?? null,
      recordedBy: staffOf(names, row.created_by),
      recordedAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
      voidedBy: row.voided_by === null ? null : staffOf(names, row.voided_by),
      voidedAt: isoOrNull(row.voided_at),
      givenBackOn,
      payment:
        paid === undefined
          ? null
          : {
              id: paid.id,
              platform: paid.platform as PaymentPlatform,
              source: paid.name,
              reference: paid.external_id,
              feeMinor: Number(paid.fee_minor),
            },
      deposit: deposit === undefined ? null : { ...deposit, coming: Boolean(deposit.coming) },
      replaces: row.replaces_id,
      replacedBy: instead?.id ?? null,
      fixed: row.claim_id !== null || small.length > 0,
    };
  }

  const getGift = ({ tx, input }: Args<GiftParams>): Promise<Gift> =>
    readGift(tx, input.params.giftId);

  /** Refuses what a gift cannot say: words, records and funds that are not the organisation's own. */
  async function check(tx: Tx, body: GiftInput, had: GiftValues | null): Promise<void> {
    const db = fundraisingDb(tx);
    if (!mayUse(await readSettings(tx), 'methods', body.methodKey, had?.method_key)) {
      throw field('methodKey', fundraisingMessages.method);
    }
    if (body.receivedOn > (await deps.today(tx))) {
      throw field('receivedOn', fundraisingMessages.receivedOn);
    }
    await checkMoney(deps, tx, body, had);
    if (body.donorId !== null && body.donorId !== had?.donor_party_id) {
      if (!(await deps.supporters(tx, [body.donorId])).has(body.donorId)) {
        throw field('donorId', fundraisingMessages.donor);
      }
    }
    if (body.promiseId !== null) {
      const promise = await db
        .selectFrom('fundraising.promise')
        .select(['donor_party_id', 'currency'])
        .where('id', '=', body.promiseId)
        .executeTakeFirst();
      if (promise?.donor_party_id !== body.donorId || promise.currency !== body.currency) {
        throw field('promiseId', fundraisingMessages.promise);
      }
    }
    if (body.legacyId !== null) {
      const legacy = await db
        .selectFrom('fundraising.legacy')
        .select('currency')
        .where('id', '=', body.legacyId)
        .executeTakeFirst();
      if (legacy?.currency !== body.currency) {
        throw field('legacyId', fundraisingMessages.legacy);
      }
    }
    if (body.askId !== null) {
      const ask = await db
        .selectFrom('fundraising.ask')
        .select('currency')
        .where('id', '=', body.askId)
        .executeTakeFirst();
      if (ask?.currency !== body.currency) throw field('askId', fundraisingMessages.ask);
    }
  }

  /**
   * Whether a gift like this one is recorded already: the same amount on the
   * same day, from the same donor or with the same reference, and nothing
   * else about the two that tells them apart. Cash and loose cheques often
   * have neither, so there it is one given the same way for the same campaign
   * and fund (#967).
   */
  async function isAlike(
    tx: Tx,
    {
      donorId,
      reference,
      receivedOn,
      amountMinor,
      currency,
      methodKey,
      campaignId,
      fundId,
    }: GiftInput,
  ): Promise<boolean> {
    const unnamed = donorId === null && reference === null;
    const gifts = await fundraisingDb(tx)
      .selectFrom('fundraising.gift')
      .select(['donor_party_id', 'reference', 'method_key', 'campaign_id', 'fund_id'])
      .where('status', '=', 'recorded')
      .where('received_on', '=', receivedOn)
      .where('amount_minor', '=', String(amountMinor))
      .where('currency', '=', currency)
      .execute();
    return gifts.some((gift) => {
      if (unnamed) {
        return (
          gift.donor_party_id === null &&
          gift.reference === null &&
          gift.method_key === methodKey &&
          gift.campaign_id === campaignId &&
          gift.fund_id === fundId
        );
      }
      const both = [
        [donorId, gift.donor_party_id],
        [reference?.toLowerCase() ?? null, gift.reference?.toLowerCase() ?? null],
      ].filter(([one, other]) => one !== null && other !== null);
      return both.length > 0 && both.every(([one, other]) => one === other);
    });
  }

  async function recordGift({
    tx,
    context,
    input: { body },
  }: Args<{ body: GiftInput }>): Promise<Gift> {
    await check(tx, body, null);
    // Two people with the same paying-in slip can press the button in the same moment.
    await oneAtATime(tx, `gift.${body.receivedOn}.${String(body.amountMinor)}`);
    if (body.another !== true && (await isAlike(tx, body))) {
      throw field('another', fundraisingMessages.giftAlike);
    }
    const row = giftValues(body);
    const { id } = await fundraisingDb(tx)
      .insertInto('fundraising.gift')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...row,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'fundraising.gift.recorded',
      entityId: id,
      ...(body.donorId === null ? {} : { subjectPartyId: body.donorId }),
      changes: changesBetween('fundraising.gift', {}, row, GIFT_UNKEPT),
    });
    return readGift(tx, id);
  }

  async function locked(tx: Tx, giftId: string) {
    const row = await fundraisingDb(tx)
      .selectFrom('fundraising.gift')
      .selectAll()
      .select((eb) => eb.cast<string>('received_on', 'text').as('received_on'))
      .where('id', '=', giftId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status === 'voided') throw deps.refuse(409, fundraisingRefusals.giftVoided);
    return {
      ...row,
      amount_minor: Number(row.amount_minor),
      benefit_minor: Number(row.benefit_minor),
    };
  }

  /** Whether the gift came from a payment service or a giving site. */
  const hasPayment = async (tx: Tx, giftId: string): Promise<boolean> =>
    (await fundraisingDb(tx)
      .selectFrom('fundraising.payment')
      .select('id')
      .where('gift_id', '=', giftId)
      .where('kind', 'in', [...incomingKinds])
      .executeTakeFirst()) !== undefined;

  const claimOn = (tx: Tx, giftId: string) =>
    fundraisingDb(tx)
      .selectFrom('fundraising.claim_line as l')
      .innerJoin('fundraising.claim as c', 'c.id', 'l.claim_id')
      .select('c.status')
      .where('l.gift_id', '=', giftId)
      .where('l.kind', '=', 'gift')
      .executeTakeFirst();

  async function updateGift({
    tx,
    context,
    input: { params, body },
  }: Args<GiftParams & { body: GiftInput }>): Promise<Gift> {
    const { giftId } = params;
    const before = await locked(tx, giftId);
    await check(tx, body, before as unknown as GiftValues);
    // HMRC was told who gave it, so the claim and the gift go on agreeing.
    if (before.donor_party_id !== body.donorId && (await claimOn(tx, giftId)) !== undefined) {
      throw deps.refuse(409, fundraisingRefusals.giftClaimed);
    }
    if (
      (before.amount_minor !== body.amountMinor || before.currency !== body.currency) &&
      (before.deposit_id !== null || (await hasPayment(tx, giftId)))
    ) {
      throw deps.refuse(409, fundraisingRefusals.giftAmountFixed);
    }
    if (body.giftAidBar === null && before.gift_aid_bar !== null) {
      const payments = await fundraisingDb(tx)
        .selectFrom('fundraising.payment')
        .select(['platform', 'payment_ref'])
        .where('gift_id', '=', giftId)
        .where('kind', 'in', [...incomingKinds])
        .execute();
      const claimed = await claimedByTheSite(tx, payments);
      if (payments.some((payment) => claimed(payment))) {
        throw deps.refuse(409, fundraisingRefusals.giftSiteClaims);
      }
    }
    const after = giftValues(body);
    const changes = changesBetween('fundraising.gift', before, after, GIFT_UNKEPT);
    // A letter already written thanked another donor, or for another amount.
    const thankAgain =
      before.donor_party_id !== after.donor_party_id ||
      before.amount_minor !== after.amount_minor ||
      before.currency !== after.currency;
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        fundraisingDb(tx)
          .updateTable('fundraising.gift')
          .set((eb) => ({
            ...onlyChanged(before, after),
            ...(thankAgain ? { thanks_due_since: eb.fn<Date>('now', []) } : {}),
            updated_by: context.membership.id,
          }))
          .where('id', '=', giftId)
          .execute(),
      );
      const subject = body.donorId ?? before.donor_party_id;
      await context.audit.record({
        action: 'fundraising.gift.changed',
        entityId: giftId,
        ...(subject === null ? {} : { subjectPartyId: subject }),
        changes,
      });
    }
    return readGift(tx, giftId);
  }

  async function voidGift({
    tx,
    context,
    input: { params, body },
  }: Args<GiftParams & { body: VoidGift }>): Promise<Gift> {
    const { giftId } = params;
    const before = await locked(tx, giftId);
    if (
      (await claimOn(tx, giftId))?.status === 'draft' ||
      (await smallClaimsOf(tx, giftId)).some(({ status }) => status === 'draft')
    ) {
      throw deps.refuse(409, fundraisingRefusals.giftInDraft);
    }
    if (body.reason === 'mistake') {
      if (before.deposit_id !== null) throw deps.refuse(409, fundraisingRefusals.giftPaidIn);
      if (await hasPayment(tx, giftId)) throw deps.refuse(409, fundraisingRefusals.giftHasPayment);
    }
    const today = await deps.today(tx);
    const backOn = body.reason === 'mistake' ? null : (body.givenBackOn ?? today);
    if (backOn !== null && (backOn < before.received_on || backOn > today)) {
      throw field('givenBackOn', fundraisingMessages.givenBackOn);
    }
    await fundraisingDb(tx)
      .updateTable('fundraising.gift')
      .set((eb) => ({
        status: 'voided',
        void_reason: body.reason,
        given_back_on: backOn,
        voided_at: eb.fn<Date>('now', []),
        voided_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where('id', '=', giftId)
      .execute();
    await context.audit.record({
      action: 'fundraising.gift.voided',
      entityId: giftId,
      ...(before.donor_party_id === null ? {} : { subjectPartyId: before.donor_party_id }),
      changes: {
        'fundraising.gift.status': { before: 'recorded', after: 'voided' },
        'fundraising.gift.void_reason': { after: body.reason },
        ...(backOn === null ? {} : { 'fundraising.gift.given_back_on': { after: backOn } }),
      },
    });
    return readGift(tx, giftId);
  }

  return { getFundraisingChoices, listGifts, getGift, readGift, recordGift, updateGift, voidGift };
}
