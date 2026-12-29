// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Claiming on small donations in cash or by contactless card (ADR 0104).
// They go on the same claim as Gift Aid. A person sees the working for each
// tax year and chooses the years to claim. A line says how much of a gift a
// claim was made on, because the limit for a year can fall inside one, such
// as a collection tin. A gift paid back after it was claimed on is given
// back on the next claim.

import {
  arrivalOf,
  fundraisingMessages,
  fundraisingRefusals,
  GIFT_AID_CURRENCY,
  incomingKinds,
  openTaxYears,
  shareSmall,
  SMALL_DONATION_MINOR,
  smallClaimBy,
  smallLimit,
  taxOn,
  taxYearDays,
  taxYearOf,
  type ClaimSmallYear,
  type FundraisingSettings,
  type SmallYear,
} from '../contracts/index.ts';
import { fundraisingDb, present, type FundraisingDependencies, type Tx } from './context.ts';
import { readSettings } from './settings.ts';

const LINE = 'fundraising.small_line';

/** The organisations that gave in the ways that count: only people's donations do. */
async function organisationsAmong(
  deps: FundraisingDependencies,
  tx: Tx,
  methods: readonly string[],
): Promise<string[]> {
  const donors = present(
    (
      await fundraisingDb(tx)
        .selectFrom('fundraising.gift')
        .select('donor_party_id')
        .distinct()
        .where('donor_party_id', 'is not', null)
        .where('method_key', 'in', [...methods])
        .execute()
    ).map((row) => row.donor_party_id),
  );
  const names = await deps.supporters(tx, donors);
  return donors.filter((id) => names.get(id)?.kind === 'organisation');
}

interface SmallRules {
  readonly methods: readonly string[];
  readonly collections: readonly string[];
  /** The ways whose money has reached the bank only once somebody says it was paid in. */
  readonly paidIn: readonly string[];
  readonly organisations: readonly string[];
}

/** What counts, or null where the organisation claims on none. */
async function smallRules(
  deps: FundraisingDependencies,
  tx: Tx,
  settings: Pick<FundraisingSettings, 'smallDonations' | 'words'>,
): Promise<SmallRules | null> {
  const { on, methods, collections } = settings.smallDonations;
  if (!on || methods.length === 0) return null;
  return {
    methods,
    collections,
    paidIn: settings.words.methods
      .filter((method) => methods.includes(method.key) && arrivalOf(method) !== 'alone')
      .map(({ key }) => key),
    organisations: await organisationsAmong(deps, tx, methods),
  };
}

/**
 * The gifts of a tax year that count, each with how much of it is on a claim
 * already and whether it has reached the bank. A donor who said no to Gift
 * Aid made no declaration, so theirs count. A gift that any declaration
 * covers is for Gift Aid instead.
 */
function smallGifts(tx: Tx, rules: SmallRules, taxYear: number) {
  const { startsOn, endsOn } = taxYearDays(taxYear);
  const db = fundraisingDb(tx);
  const inner = db
    .selectFrom('fundraising.gift as g')
    .innerJoin('fundraising.gift_aid as a', 'a.gift_id', 'g.id')
    .where('g.status', '=', 'recorded')
    .where('g.received_on', '>=', startsOn)
    .where('g.received_on', '<=', endsOn)
    .where('g.currency', '=', GIFT_AID_CURRENCY)
    .where('g.method_key', 'in', [...rules.methods])
    .where('g.legacy_id', 'is', null)
    .where('g.benefit_minor', '=', '0')
    .where('a.declaration_id', 'is', null)
    .where('a.claim_id', 'is', null)
    .where((eb) => eb.or([eb('g.gift_aid_bar', 'is', null), eb('g.gift_aid_bar', '=', 'declined')]))
    .where((eb) =>
      eb.or([
        eb.and([
          eb('g.amount_minor', '<=', String(SMALL_DONATION_MINOR)),
          // What is left of a larger donation, part of which was paid back, was never a small one.
          eb.not(
            eb.exists(
              eb
                .selectFrom('fundraising.payment as p')
                .select('p.id')
                .whereRef('p.gift_id', '=', 'g.id')
                .where('p.kind', 'in', [...incomingKinds])
                .where('p.amount_minor', '>', String(SMALL_DONATION_MINOR)),
            ),
          ),
        ]),
        // Many people's donations in one. What a donor we can name gave is one donation.
        ...(rules.collections.length === 0
          ? []
          : [
              eb.and([
                eb('g.method_key', 'in', [...rules.collections]),
                eb('g.donor_party_id', 'is', null),
              ]),
            ]),
      ]),
    )
    .$if(rules.organisations.length > 0, (query) =>
      query.where((eb) =>
        eb.or([
          eb('g.donor_party_id', 'is', null),
          eb('g.donor_party_id', 'not in', [...rules.organisations]),
        ]),
      ),
    )
    .select((eb) => [
      'g.id',
      'g.received_on',
      eb.cast<string>('g.received_on', 'text').as('received_day'),
      eb(
        'g.amount_minor',
        '-',
        eb.fn.coalesce(
          eb
            .selectFrom('fundraising.small_line as s')
            .select((of) => of.cast<string>(of.fn.sum('s.amount_minor'), 'bigint').as('on'))
            .whereRef('s.gift_id', '=', 'g.id')
            .where('s.kind', '=', 'gift'),
          eb.cast<string>(eb.val('0'), 'bigint'),
        ),
      ).as('left_minor'),
      eb
        .or([
          ...(rules.paidIn.length === 0
            ? [eb.val(true)]
            : [eb('g.method_key', 'not in', [...rules.paidIn])]),
          eb('g.deposit_id', 'is not', null),
          eb.exists(
            eb
              .selectFrom('fundraising.payment as p')
              .select('p.id')
              .whereRef('p.gift_id', '=', 'g.id')
              .where('p.deposit_id', 'is not', null),
          ),
        ])
        .as('banked'),
    ]);
  return db.selectFrom(inner.as('gift')).where('gift.left_minor', '>', '0');
}

/** The donations Gift Aid is claimed on in a tax year, on any claim, less those paid back since. */
async function giftAided(tx: Tx, taxYear: number): Promise<number> {
  const { startsOn, endsOn } = taxYearDays(taxYear);
  const { amount } = await fundraisingDb(tx)
    .selectFrom('fundraising.claim_line as l')
    .innerJoin('fundraising.gift as g', 'g.id', 'l.gift_id')
    .select((eb) => eb.fn.sum<string | null>('l.donation_minor').as('amount'))
    .where('l.kind', '=', 'gift')
    .where('g.status', '=', 'recorded')
    .where('l.given_on', '>=', startsOn)
    .where('l.given_on', '<=', endsOn)
    .executeTakeFirstOrThrow();
  return Number(amount ?? 0);
}

/** What claims were made on in a tax year, less what was given back: on one claim, or on the rest. */
async function smallClaimed(
  tx: Tx,
  taxYear: number,
  claimId: string | null,
): Promise<{ readonly here: number; readonly elsewhere: number }> {
  const { startsOn, endsOn } = taxYearDays(taxYear);
  const rows = await fundraisingDb(tx)
    .selectFrom(LINE)
    .select((eb) => ['claim_id', 'kind', eb.fn.sum<string>('amount_minor').as('amount')])
    .where('given_on', '>=', startsOn)
    .where('given_on', '<=', endsOn)
    .groupBy(['claim_id', 'kind'])
    .execute();
  let here = 0;
  let elsewhere = 0;
  for (const row of rows) {
    const amount = Number(row.amount) * (row.kind === 'gift' ? 1 : -1);
    // What a draft gives back is no longer claimed whether or not it goes on this one.
    if (row.claim_id === claimId && row.kind === 'gift') here += amount;
    else elsewhere += amount;
  }
  return { here, elsewhere };
}

async function yearOf(
  tx: Tx,
  rules: SmallRules,
  taxYear: number,
  draft: DraftClaim | null,
  ratePercent: number,
): Promise<SmallYear> {
  const rows = await smallGifts(tx, rules, taxYear)
    // The claim being made up takes nothing given after its last day.
    .$if(draft !== null, (query) => query.where('gift.received_day', '<=', draft?.toOn ?? ''))
    .select((eb) => [
      'gift.banked',
      eb.fn.countAll<string>().as('gifts'),
      eb.fn.sum<string>('gift.left_minor').as('amount'),
    ])
    .groupBy('gift.banked')
    .execute();
  const banked = rows.find((row) => row.banked);
  const unbanked = rows.find((row) => !row.banked);
  const giftAidMinor = await giftAided(tx, taxYear);
  const { here, elsewhere } = await smallClaimed(tx, taxYear, draft?.id ?? null);
  const limitMinor = smallLimit(giftAidMinor);
  // What is on the claim being made up can go on it again.
  const eligibleMinor = Number(banked?.amount ?? 0) + here;
  const canClaimMinor = Math.max(0, Math.min(eligibleMinor, limitMinor - elsewhere));
  return {
    taxYear,
    ...taxYearDays(taxYear),
    claimBy: smallClaimBy(taxYear),
    gifts: Number(banked?.gifts ?? 0),
    eligibleMinor,
    unbankedGifts: Number(unbanked?.gifts ?? 0),
    unbankedMinor: Number(unbanked?.amount ?? 0),
    giftAidMinor,
    limitMinor,
    claimedMinor: elsewhere,
    draftMinor: here,
    canClaimMinor,
    taxMinor: taxOn(canClaimMinor, ratePercent),
  };
}

/** Every tax year that can still be claimed on, with its working, latest first. */
export async function readSmallYears(
  deps: FundraisingDependencies,
  tx: Tx,
  draft: DraftClaim | null,
  ratePercent: number,
): Promise<{ on: boolean; years: SmallYear[] }> {
  const rules = await smallRules(deps, tx, await readSettings(tx));
  if (rules === null) return { on: false, years: [] };
  const years: SmallYear[] = [];
  for (const taxYear of openTaxYears(await deps.today(tx))) {
    years.push(await yearOf(tx, rules, taxYear, draft, ratePercent));
  }
  return { on: true, years };
}

export interface DraftClaim {
  readonly id: string;
  /** The last day of the gifts on it. */
  readonly toOn: string;
}

/** Puts the small donations of these tax years on a claim, in place of any that were on it. */
export async function putSmallOn(
  deps: FundraisingDependencies,
  tx: Tx,
  claim: DraftClaim,
  taxYears: readonly number[],
  membershipId: string,
): Promise<{ readonly taxYear: number; readonly amountMinor: number }[]> {
  const db = fundraisingDb(tx);
  await db.deleteFrom(LINE).where('claim_id', '=', claim.id).where('kind', '=', 'gift').execute();
  if (taxYears.length === 0) return [];
  const rules = await smallRules(deps, tx, await readSettings(tx));
  if (rules === null) throw deps.refuse(409, fundraisingRefusals.smallOff);
  const open = openTaxYears(await deps.today(tx));
  const put: { taxYear: number; amountMinor: number }[] = [];
  for (const taxYear of taxYears) {
    const nothing = deps.refuse(400, fundraisingMessages.smallYears, [
      { field: 'taxYears', message: fundraisingMessages.smallYears },
    ]);
    if (!open.includes(taxYear)) throw nothing;
    const { startsOn, endsOn } = taxYearDays(taxYear);
    // Whoever is changing one of these gifts, or taking it out, goes first or waits.
    await db
      .selectFrom('fundraising.gift')
      .select('id')
      .where('status', '=', 'recorded')
      .where('method_key', 'in', [...rules.methods])
      .where('received_on', '>=', startsOn)
      .where('received_on', '<=', endsOn)
      .orderBy('id')
      .forUpdate()
      .execute();
    const gifts = await smallGifts(tx, rules, taxYear)
      .select(['gift.id', 'gift.received_day', 'gift.left_minor'])
      .where('gift.banked', '=', true)
      .where('gift.received_day', '<=', claim.toOn)
      .orderBy('gift.received_on')
      .orderBy('gift.id')
      .execute();
    const { elsewhere } = await smallClaimed(tx, taxYear, claim.id);
    const shared = shareSmall(
      gifts.map((gift) => ({
        id: gift.id,
        on: gift.received_day,
        leftMinor: Number(gift.left_minor),
      })),
      smallLimit(await giftAided(tx, taxYear)) - elsewhere,
    );
    if (shared.length === 0) throw nothing;
    for (let start = 0; start < shared.length; start += LINES_AT_ONCE) {
      await db
        .insertInto(LINE)
        .values((eb) =>
          shared.slice(start, start + LINES_AT_ONCE).map((gift) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            claim_id: claim.id,
            gift_id: gift.id,
            kind: 'gift',
            amount_minor: gift.amountMinor,
            given_on: gift.on,
            created_by: membershipId,
          })),
        )
        .execute();
    }
    put.push({ taxYear, amountMinor: shared.reduce((sum, gift) => sum + gift.amountMinor, 0) });
  }
  return put;
}

/** How many lines one statement adds: PostgreSQL allows 65,535 values in one. */
const LINES_AT_ONCE = 1_000;

/** The gifts any tax claimed on goes back for: taken out, or claimed on by a giving site too. */
export const taxGoesBack = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.gift')
    .select('id')
    .where((eb) => eb.or([eb('status', '=', 'voided'), eb('gift_aid_bar', '=', 'platform')]));

/** Gives back, on a claim, what was claimed on small donations paid back since they were claimed. */
export async function giveSmallBack(
  tx: Tx,
  claimId: string,
  membershipId: string,
): Promise<number> {
  const db = fundraisingDb(tx);
  const given = await db
    .insertInto(LINE)
    .columns(['tenant_id', 'claim_id', 'gift_id', 'kind', 'amount_minor', 'given_on', 'created_by'])
    .expression(
      db
        .selectFrom('fundraising.small_line as s')
        .innerJoin('fundraising.claim as c', 'c.id', 's.claim_id')
        .innerJoin('fundraising.gift as g', 'g.id', 's.gift_id')
        .where('s.kind', '=', 'gift')
        .where('c.status', '<>', 'draft')
        .where('g.id', 'in', taxGoesBack(tx))
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('fundraising.small_line as b')
                .select('b.id')
                .whereRef('b.gift_id', '=', 's.gift_id')
                .where('b.kind', '=', 'adjustment'),
            ),
          ),
        )
        .groupBy(['s.tenant_id', 's.gift_id', 's.given_on'])
        .select((eb) => [
          's.tenant_id',
          eb.cast<string>(eb.val(claimId), 'uuid').as('claim_id'),
          's.gift_id',
          eb.cast<string>(eb.val('adjustment'), 'text').as('kind'),
          eb.cast<string>(eb.fn.sum('s.amount_minor'), 'bigint').as('amount_minor'),
          's.given_on',
          eb.cast<string>(eb.val(membershipId), 'uuid').as('created_by'),
        ]),
    )
    .executeTakeFirst();
  return Number(given.numInsertedOrUpdatedRows ?? 0);
}

export interface ClaimSmall {
  readonly years: readonly ClaimSmallYear[];
  readonly donationsMinor: number;
  readonly givenBackMinor: number;
  readonly first: string;
  readonly last: string;
}

/** The small donations on each claim, by tax year, latest first. */
export async function smallOnClaims(
  tx: Tx,
  claimId?: string,
): Promise<ReadonlyMap<string, ClaimSmall>> {
  let query = fundraisingDb(tx).selectFrom(LINE);
  if (claimId !== undefined) query = query.where('claim_id', '=', claimId);
  const rows = await query
    .select((eb) => [
      'claim_id',
      'kind',
      eb.cast<string>('given_on', 'text').as('given_day'),
      eb.fn.countAll<string>().as('gifts'),
      eb.fn.sum<string>('amount_minor').as('amount'),
    ])
    .groupBy(['claim_id', 'kind', 'given_on'])
    .orderBy('given_on', 'desc')
    .execute();
  return new Map(
    [...Map.groupBy(rows, (row) => row.claim_id)].map(([id, own]) => {
      const years = [...Map.groupBy(own, (row) => taxYearOf(row.given_day))].map(
        ([taxYear, some]): ClaimSmallYear => {
          const claimed = some.filter((row) => row.kind === 'gift');
          const total = (lines: typeof some) =>
            lines.reduce((sum, row) => sum + Number(row.amount), 0);
          return {
            taxYear,
            gifts: claimed.reduce((sum, row) => sum + Number(row.gifts), 0),
            donationsMinor: total(claimed),
            givenBackMinor: total(some) - total(claimed),
          };
        },
      );
      const days = own.map((row) => row.given_day);
      return [
        id,
        {
          years,
          donationsMinor: years.reduce((sum, year) => sum + year.donationsMinor, 0),
          givenBackMinor: years.reduce((sum, year) => sum + year.givenBackMinor, 0),
          first: days.at(-1) ?? '',
          last: days[0] ?? '',
        },
      ];
    }),
  );
}

/** The tax a claim's small donations come to, after what it gives back on earlier ones. */
export const smallTax = (small: ClaimSmall | undefined, ratePercent: number): number =>
  small === undefined
    ? 0
    : taxOn(small.donationsMinor, ratePercent) - taxOn(small.givenBackMinor, ratePercent);

/** Refuses to send a claim whose small donations are too late, or more than the year now allows. */
export async function checkSmall(
  deps: FundraisingDependencies,
  tx: Tx,
  claimId: string,
  small: ClaimSmall,
  sentOn: string,
): Promise<void> {
  for (const { taxYear, donationsMinor } of small.years) {
    if (donationsMinor === 0) continue;
    if (smallClaimBy(taxYear) < sentOn) {
      throw deps.refuse(409, fundraisingRefusals.claimSmallLate);
    }
    const { here, elsewhere } = await smallClaimed(tx, taxYear, claimId);
    if (here + elsewhere > smallLimit(await giftAided(tx, taxYear))) {
      throw deps.refuse(409, fundraisingRefusals.claimSmallOver);
    }
  }
}

/** Takes off a claim the small donations that were taken out, or claimed on by a site, since it was sent. */
export async function dropSmallTakenOut(tx: Tx, claimId: string): Promise<void> {
  await fundraisingDb(tx)
    .deleteFrom(LINE)
    .where('claim_id', '=', claimId)
    .where('kind', '=', 'gift')
    .where('gift_id', 'in', taxGoesBack(tx))
    .execute();
}

export async function deleteSmallLines(tx: Tx, claimId: string): Promise<void> {
  await fundraisingDb(tx).deleteFrom(LINE).where('claim_id', '=', claimId).execute();
}

/** The claims a gift is on as a small donation, each with how much of it. */
export async function smallClaimsOf(tx: Tx, giftId: string) {
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.small_line as s')
    .innerJoin('fundraising.claim as c', 'c.id', 's.claim_id')
    .select(['c.id', 'c.number', 'c.status', 's.amount_minor'])
    .where('s.gift_id', '=', giftId)
    .where('s.kind', '=', 'gift')
    .orderBy('c.number')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    status: row.status,
    amountMinor: Number(row.amount_minor),
  }));
}
