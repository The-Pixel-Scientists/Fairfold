// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gift Aid claims. A person makes one up from every gift that is ready,
// downloads the schedule, sends it to HMRC and says here that they did and
// what came back. Nothing is sent to HMRC from here. A line keeps the donor
// as HMRC was told of them. A gift paid back after it was claimed is given
// back on the next claim.

import {
  basicRateOn,
  CLAIM_LINES_PAGE_SIZE,
  financialYearOf,
  fundraisingMessages,
  fundraisingRefusals,
  KEEP_YEARS,
  monthsAfter,
  scheduleLines,
  taxOn,
  type AidStanding,
  type Claim,
  type ClaimInput,
  type ClaimSmallDonations,
  type ClaimRow,
  type ClaimSchedule,
  type ClaimStatus,
  type GiftAid,
  type ScheduleLayout,
  type SentClaim,
  type SettledClaim,
  type SmallDonations,
} from '../contracts/index.ts';
import {
  fieldProblem,
  fundraisingDb,
  iso,
  readTenant,
  refusing,
  shownPage,
  type Args,
  type FundraisingContext,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';
import { NO_NAME } from './declarations.ts';
import { readSettings } from './settings.ts';
import {
  checkSmall,
  deleteSmallLines,
  dropSmallTakenOut,
  giveSmallBack,
  putSmallOn,
  readSmallYears,
  smallOnClaims,
  smallTax,
  taxGoesBack,
  type ClaimSmall,
} from './small-donations.ts';
import { claimBy, giftsStanding, readAidFacts } from './standing.ts';

export interface ClaimParams {
  readonly params: { readonly claimId: string };
}

/** What holds a gift up, in the order a person would put it right. */
const HELD: readonly AidStanding[] = ['undeclared', 'unconfirmed', 'benefit', 'late', 'barred'];

/** The tax to give back for gifts taken out, or claimed on by a giving site, since a claim was sent. */
async function owedBack(tx: Tx): Promise<number> {
  const rows = await fundraisingDb(tx)
    .selectFrom('fundraising.gift as g')
    .innerJoin('fundraising.gift_aid as a', 'a.gift_id', 'g.id')
    .innerJoin('fundraising.claim as c', 'c.id', 'a.claim_id')
    .select((eb) => ['c.rate_percent', eb.fn.sum<string>('g.amount_minor').as('amount')])
    .where('g.id', 'in', taxGoesBack(tx))
    .where('a.claim_status', '<>', 'draft')
    .where('a.given_back_claim_id', 'is', null)
    .groupBy('c.rate_percent')
    .execute();
  return rows.reduce((sum, row) => sum + taxOn(Number(row.amount), row.rate_percent), 0);
}

/** What is ready to claim, and by when. */
export async function readyToClaim(deps: FundraisingDependencies, tx: Tx) {
  const facts = await readAidFacts(deps, tx);
  const rate = basicRateOn(await deps.today(tx));
  const rows = await giftsStanding(tx, facts)
    .select((eb) => [
      'gift.standing',
      eb.fn.countAll<string>().as('gifts'),
      eb.fn.count<string>('gift.donor_party_id').distinct().as('donors'),
      eb.fn.sum<string>('gift.amount_minor').as('amount'),
      eb.fn.min<string>('gift.received_day').as('first'),
    ])
    .where('gift.standing', 'in', ['ready', ...HELD])
    .groupBy('gift.standing')
    .execute();
  const ready = rows.find(({ standing }) => standing === 'ready');
  const donationsMinor = Number(ready?.amount ?? 0);
  return {
    ready: {
      gifts: Number(ready?.gifts ?? 0),
      donationsMinor,
      taxMinor: taxOn(donationsMinor, rate),
      adjustmentMinor: await owedBack(tx),
      claimBy: ready === undefined ? null : claimBy(ready.first, facts.startMonth),
    },
    held: HELD.flatMap((standing) => {
      const row = rows.find((held) => held.standing === standing);
      if (row === undefined) return [];
      const amount = Number(row.amount);
      return [
        {
          standing,
          gifts: Number(row.gifts),
          donors: Number(row.donors),
          donationsMinor: amount,
          taxMinor: taxOn(amount, rate),
        },
      ];
    }),
  };
}

interface Figures {
  gifts: number;
  donors: number;
  donationsMinor: number;
  adjustmentMinor: number;
  overseas: number;
  first: string | null;
  last: string | null;
}

/** Each claim's gifts added up, and the tax it gives back at the rate it was claimed at. */
async function claimFigures(tx: Tx, claimId?: string): Promise<ReadonlyMap<string, Figures>> {
  let query = fundraisingDb(tx).selectFrom('fundraising.claim_line as l');
  if (claimId !== undefined) query = query.where('l.claim_id', '=', claimId);
  const rows = await query
    .innerJoin('fundraising.claim_line as o', (join) =>
      join.onRef('o.gift_id', '=', 'l.gift_id').on('o.kind', '=', 'gift'),
    )
    .innerJoin('fundraising.claim as c', 'c.id', 'o.claim_id')
    .select((eb) => [
      'l.claim_id',
      'l.kind',
      'c.rate_percent',
      eb.fn.countAll<string>().as('lines'),
      eb.fn.count<string>('l.donor_party_id').distinct().as('donors'),
      eb.fn.sum<string>('l.donation_minor').as('amount'),
      eb.fn.countAll<string>().filterWhere('l.overseas', '=', true).as('overseas'),
      eb.cast<string>(eb.fn.min('l.given_on'), 'text').as('first'),
      eb.cast<string>(eb.fn.max('l.given_on'), 'text').as('last'),
    ])
    .groupBy(['l.claim_id', 'l.kind', 'c.rate_percent'])
    .execute();
  const found = new Map<string, Figures>();
  for (const row of rows) {
    const figures = found.get(row.claim_id) ?? {
      gifts: 0,
      donors: 0,
      donationsMinor: 0,
      adjustmentMinor: 0,
      overseas: 0,
      first: null,
      last: null,
    };
    if (row.kind === 'gift') {
      figures.gifts = Number(row.lines);
      figures.donors = Number(row.donors);
      figures.donationsMinor = Number(row.amount);
      figures.overseas = Number(row.overseas);
      figures.first = row.first;
      figures.last = row.last;
    } else {
      figures.adjustmentMinor += taxOn(Number(row.amount), row.rate_percent);
    }
    found.set(row.claim_id, figures);
  }
  return found;
}

const claims = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.claim')
    .select((eb) => [
      'id',
      'number',
      'status',
      eb.cast<string>('to_on', 'text').as('to_on'),
      'rate_percent',
      eb.cast<string | null>('sent_on', 'text').as('sent_on'),
      'hmrc_reference',
      eb.cast<string | null>('settled_on', 'text').as('settled_on'),
      'received_minor',
      'note',
      'updated_at',
    ]);

type Row = Awaited<ReturnType<ReturnType<typeof claims>['execute']>>[number];

function described(
  row: Row,
  figures: Figures | undefined,
  small: ClaimSmall | undefined,
): ClaimRow {
  const donationsMinor = figures?.donationsMinor ?? 0;
  const adjustmentMinor = figures?.adjustmentMinor ?? 0;
  return {
    id: row.id,
    number: row.number,
    status: row.status as ClaimStatus,
    toOn: row.to_on,
    gifts: figures?.gifts ?? 0,
    donors: figures?.donors ?? 0,
    donationsMinor,
    adjustmentMinor,
    smallMinor: (small?.donationsMinor ?? 0) - (small?.givenBackMinor ?? 0),
    taxMinor:
      taxOn(donationsMinor, row.rate_percent) - adjustmentMinor + smallTax(small, row.rate_percent),
    sentOn: row.sent_on,
    settledOn: row.settled_on,
    receivedMinor: row.received_minor === null ? null : Number(row.received_minor),
  };
}

export async function readClaims(tx: Tx): Promise<ClaimRow[]> {
  const figures = await claimFigures(tx);
  const small = await smallOnClaims(tx);
  const rows = await claims(tx).orderBy('number', 'desc').execute();
  return rows.map((row) => described(row, figures.get(row.id), small.get(row.id)));
}

export function claimHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, fundraisingRefusals);

  async function getGiftAid({ tx }: Args<unknown>): Promise<GiftAid> {
    const { giftAid } = await readSettings(tx);
    const { name } = await readTenant(tx);
    const covered = await fundraisingDb(tx)
      .selectFrom('fundraising.declaration')
      .select((eb) => [
        eb.fn.count<string>('donor_party_id').distinct().as('donors'),
        eb.fn
          .countAll<string>()
          .filterWhere('way', '=', 'spoken')
          .filterWhere('confirmed_on', 'is', null)
          .as('unconfirmed'),
      ])
      .where('ended_on', 'is', null)
      .where('emptied_at', 'is', null)
      .executeTakeFirstOrThrow();
    return {
      charityName: giftAid.charityName === '' ? name : giftAid.charityName,
      ...(await readyToClaim(deps, tx)),
      declarations: {
        donors: Number(covered.donors),
        unconfirmed: Number(covered.unconfirmed),
      },
      claims: await readClaims(tx),
    };
  }

  async function readClaim(tx: Tx, claimId: string, page = 1): Promise<Claim> {
    const row = await claims(tx).where('id', '=', claimId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const figures = (await claimFigures(tx, claimId)).get(claimId);
    const small = (await smallOnClaims(tx, claimId)).get(claimId);
    const { giftAid } = await readSettings(tx);
    const { name } = await readTenant(tx);
    const db = fundraisingDb(tx);
    const { count } = await db
      .selectFrom('fundraising.claim_line')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('claim_id', '=', claimId)
      .executeTakeFirstOrThrow();
    const linesTotal = Number(count);
    const shown = shownPage(linesTotal, page, CLAIM_LINES_PAGE_SIZE);
    const lines = await db
      .selectFrom('fundraising.claim_line')
      .select((eb) => [
        'id',
        'gift_id',
        'donor_party_id',
        'kind',
        'donation_minor',
        eb.cast<string>('given_on', 'text').as('given_day'),
        'title',
        'first_name',
        'last_name',
        'overseas',
        'emptied_at',
      ])
      .where('claim_id', '=', claimId)
      // What it gives back comes first, because there is little of it.
      .orderBy('kind')
      .orderBy('given_on')
      .orderBy('id')
      .limit(CLAIM_LINES_PAGE_SIZE)
      .offset((shown - 1) * CLAIM_LINES_PAGE_SIZE)
      .execute();
    return {
      ...described(row, figures, small),
      ratePercent: row.rate_percent,
      charityName: giftAid.charityName === '' ? name : giftAid.charityName,
      firstGiftOn: figures?.first ?? null,
      overseas: figures?.overseas ?? 0,
      hmrcReference: row.hmrc_reference,
      note: row.note,
      small: [...(small?.years ?? [])],
      lines: lines.map((line) => ({
        id: line.id,
        giftId: line.gift_id,
        donorId: line.donor_party_id,
        donor:
          line.emptied_at !== null
            ? null
            : [line.title, line.first_name, line.last_name]
                .filter((part) => part !== null && part !== '')
                .join(' '),
        givenOn: line.given_day,
        donationMinor: Number(line.donation_minor),
        overseas: line.overseas,
        givesBack: line.kind === 'adjustment',
      })),
      linesTotal,
      page: shown,
      pageSize: CLAIM_LINES_PAGE_SIZE,
      updatedAt: iso(row.updated_at),
    };
  }

  const getClaim = ({
    tx,
    input,
  }: Args<ClaimParams & { query: { readonly page: number } }>): Promise<Claim> =>
    readClaim(tx, input.params.claimId, input.query.page);

  async function startClaim({
    tx,
    context,
    input: { body },
  }: Args<{ body: ClaimInput }>): Promise<Claim> {
    const today = await deps.today(tx);
    if (body.toOn > today) throw field('toOn', fundraisingMessages.claimTo);
    const db = fundraisingDb(tx);
    const last = await db
      .selectFrom('fundraising.claim')
      .select((eb) => eb.fn.max<number | null>('number').as('number'))
      .executeTakeFirstOrThrow();
    const row = {
      number: (last.number ?? 0) + 1,
      to_on: body.toOn,
      rate_percent: basicRateOn(today),
    };
    const { id } = await refused(() =>
      db
        .insertInto('fundraising.claim')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...row,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    // Whoever is changing one of these gifts, or taking it out, goes first or waits.
    await db
      .selectFrom('fundraising.gift as g')
      .select('g.id')
      .where('g.status', '=', 'recorded')
      .where('g.received_on', '<=', body.toOn)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('fundraising.claim_line as l')
              .select('l.id')
              .whereRef('l.gift_id', '=', 'g.id')
              .where('l.kind', '=', 'gift'),
          ),
        ),
      )
      .orderBy('g.id')
      .forUpdate()
      .execute();
    const ready = giftsStanding(tx, await readAidFacts(deps, tx))
      .innerJoin('fundraising.declaration as d', 'd.id', 'gift.declaration_id')
      .where('gift.standing', '=', 'ready')
      .where('gift.received_day', '<=', body.toOn);
    const columns = [
      'tenant_id',
      'claim_id',
      'gift_id',
      'declaration_id',
      'donor_party_id',
      'kind',
      'donation_minor',
      'given_on',
      'title',
      'first_name',
      'last_name',
      'house',
      'postcode',
      'overseas',
      'created_by',
    ] as const;
    const added = await refused(() =>
      db
        .insertInto('fundraising.claim_line')
        .columns(columns)
        .expression(
          ready.select((eb) => [
            'gift.tenant_id',
            eb.cast<string>(eb.val(id), 'uuid').as('claim_id'),
            'gift.id as gift_id',
            'd.id as declaration_id',
            'd.donor_party_id',
            eb.cast<string>(eb.val('gift'), 'text').as('kind'),
            'gift.amount_minor',
            'gift.received_on',
            'd.title',
            'd.first_name',
            'd.last_name',
            'd.house',
            'd.postcode',
            'd.overseas',
            eb.cast<string>(eb.val(context.membership.id), 'uuid').as('created_by'),
          ]),
        )
        .executeTakeFirst(),
    );
    const gifts = Number(added.numInsertedOrUpdatedRows ?? 0);
    // A claim can be for small donations alone, which somebody chooses once it is there.
    if (
      gifts === 0 &&
      !(await readSmallYears(deps, tx, { id, toOn: row.to_on }, row.rate_percent)).years.some(
        ({ canClaimMinor }) => canClaimMinor > 0,
      )
    ) {
      throw deps.refuse(409, fundraisingRefusals.claimNothing);
    }
    // What was claimed on a gift that has since been taken out, or that a site claimed on too, is given back.
    const back = await db
      .insertInto('fundraising.claim_line')
      .columns(columns)
      .expression(
        db
          .selectFrom('fundraising.claim_line as l')
          .innerJoin('fundraising.gift as g', 'g.id', 'l.gift_id')
          .innerJoin('fundraising.gift_aid as a', 'a.gift_id', 'g.id')
          .where('l.kind', '=', 'gift')
          .where('g.id', 'in', taxGoesBack(tx))
          .where('a.claim_status', '<>', 'draft')
          .where('a.given_back_claim_id', 'is', null)
          .select((eb) => [
            'l.tenant_id',
            eb.cast<string>(eb.val(id), 'uuid').as('claim_id'),
            'l.gift_id',
            'l.declaration_id',
            'l.donor_party_id',
            eb.cast<string>(eb.val('adjustment'), 'text').as('kind'),
            'l.donation_minor',
            'l.given_on',
            'l.title',
            'l.first_name',
            'l.last_name',
            'l.house',
            'l.postcode',
            'l.overseas',
            eb.cast<string>(eb.val(context.membership.id), 'uuid').as('created_by'),
          ]),
      )
      .executeTakeFirst();
    const smallBack = await giveSmallBack(tx, id, context.membership.id);
    await context.audit.record({
      action: 'fundraising.claim.started',
      entityId: id,
      changes: {
        'fundraising.claim.number': { after: row.number },
        'fundraising.claim.to_on': { after: row.to_on },
        'fundraising.claim.rate_percent': { after: row.rate_percent },
        'fundraising.claim_line.kind': {
          after: `gifts ${String(gifts)}, adjustments ${String(back.numInsertedOrUpdatedRows ?? 0)}`,
        },
        ...(smallBack === 0
          ? {}
          : { 'fundraising.small_line.kind': { after: `adjustments ${String(smallBack)}` } }),
      },
    });
    return readClaim(tx, id);
  }

  async function locked(tx: Tx, claimId: string): Promise<Row> {
    const row = await claims(tx).where('id', '=', claimId).forUpdate().executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function draft(tx: Tx, claimId: string): Promise<Row> {
    const row = await locked(tx, claimId);
    if (row.status !== 'draft') throw deps.refuse(409, fundraisingRefusals.claimSent);
    return row;
  }

  /**
   * Once lines have left a draft, a declaration is kept only as long as the
   * lines that remain need it. An erased donor's that no line needs is
   * emptied, as their erasure would have done.
   */
  async function release(
    tx: Tx,
    lines: readonly { readonly declaration_id: string }[],
  ): Promise<void> {
    if (lines.length === 0) return;
    const db = fundraisingDb(tx);
    const ids = [...new Set(lines.map((line) => line.declaration_id))];
    await db
      .updateTable('fundraising.declaration')
      .set((eb) => ({
        keep_until: eb
          .selectFrom('fundraising.claim_line as l')
          .select((of) => of.fn.max<string | null>('l.keep_until').as('until'))
          .whereRef('l.declaration_id', '=', 'fundraising.declaration.id'),
      }))
      .where('id', 'in', ids)
      .execute();
    await db
      .updateTable('fundraising.declaration')
      .set((eb) => ({ ...NO_NAME, emptied_at: eb.fn<Date>('now', []) }))
      .where('id', 'in', ids)
      .where('keep_until', 'is', null)
      .where('emptied_at', 'is', null)
      .where((eb) => eb.fn<boolean>('party.is_erased', ['tenant_id', 'donor_party_id']))
      .execute();
  }

  async function deleteClaim({
    tx,
    context,
    input: { params },
  }: Args<ClaimParams>): Promise<undefined> {
    const { claimId } = params;
    const { number } = await draft(tx, claimId);
    await context.audit.record({
      action: 'fundraising.claim.deleted',
      entityId: claimId,
      changes: { 'fundraising.claim.number': { before: number, after: null } },
    });
    const db = fundraisingDb(tx);
    const lines = await db
      .deleteFrom('fundraising.claim_line')
      .where('claim_id', '=', claimId)
      .returning('declaration_id')
      .execute();
    await release(tx, lines);
    await deleteSmallLines(tx, claimId);
    await db.deleteFrom('fundraising.claim').where('id', '=', claimId).execute();
    return undefined;
  }

  async function removeClaimLine({
    tx,
    context,
    input: { params },
  }: Args<{
    params: { readonly claimId: string; readonly claimLineId: string };
  }>): Promise<Claim> {
    const { claimId, claimLineId } = params;
    await draft(tx, claimId);
    const line = await fundraisingDb(tx)
      .deleteFrom('fundraising.claim_line')
      .where('id', '=', claimLineId)
      .where('claim_id', '=', claimId)
      .returning(['gift_id', 'kind', 'declaration_id'])
      .executeTakeFirst();
    if (line === undefined) throw deps.refuse(409, fundraisingRefusals.claimLineGone);
    await release(tx, [line]);
    await context.audit.record({
      action: 'fundraising.claim.changed',
      entityId: claimId,
      changes: {
        'fundraising.claim_line.gift_id': { before: line.gift_id, after: null },
        'fundraising.claim_line.kind': { before: line.kind, after: null },
      },
    });
    return readClaim(tx, claimId);
  }

  async function getSmallDonations({ tx }: Args<unknown>): Promise<SmallDonations> {
    const draftClaim = await fundraisingDb(tx)
      .selectFrom('fundraising.claim')
      .select((eb) => ['id', 'number', eb.cast<string>('to_on', 'text').as('to_on'), 'updated_at'])
      .where('status', '=', 'draft')
      .executeTakeFirst();
    const rate = basicRateOn(await deps.today(tx));
    return {
      ...(await readSmallYears(
        deps,
        tx,
        draftClaim === undefined ? null : { id: draftClaim.id, toOn: draftClaim.to_on },
        rate,
      )),
      draft:
        draftClaim === undefined
          ? null
          : {
              id: draftClaim.id,
              number: draftClaim.number,
              updatedAt: iso(draftClaim.updated_at),
            },
    };
  }

  async function setClaimSmallDonations({
    tx,
    context,
    input: { params, body },
  }: Args<ClaimParams & { body: ClaimSmallDonations }>): Promise<Claim> {
    const { claimId } = params;
    const row = await draft(tx, claimId);
    const before = (await smallOnClaims(tx, claimId)).get(claimId);
    // A donation paid back since the claim was started is given back before more goes on.
    await giveSmallBack(tx, claimId, context.membership.id);
    const put = await refused(() =>
      putSmallOn(deps, tx, { id: claimId, toOn: row.to_on }, body.taxYears, context.membership.id),
    );
    // The claim is where the time they were last chosen is kept: a year taken off leaves no row.
    await fundraisingDb(tx)
      .updateTable('fundraising.claim')
      .set({ updated_by: context.membership.id })
      .where('id', '=', claimId)
      .execute();
    const said = (years: readonly { taxYear: number; amount: number }[]): string | null =>
      years.length === 0
        ? null
        : years
            .toSorted((a, b) => b.taxYear - a.taxYear)
            .map(({ taxYear, amount }) => `${String(taxYear)}: ${String(amount)}`)
            .join(', ');
    await context.audit.record({
      action: 'fundraising.claim.changed',
      entityId: claimId,
      changes: {
        'fundraising.small_line.amount_minor': {
          before: said(
            (before?.years ?? [])
              .filter(({ donationsMinor }) => donationsMinor > 0)
              .map(({ taxYear, donationsMinor }) => ({ taxYear, amount: donationsMinor })),
          ),
          after: said(put.map(({ taxYear, amountMinor }) => ({ taxYear, amount: amountMinor }))),
        },
      },
    });
    return readClaim(tx, claimId);
  }

  async function downloadClaimSchedule({
    tx,
    context,
    input: { params, query },
  }: Args<ClaimParams & { query: { readonly layout: ScheduleLayout } }>): Promise<ClaimSchedule> {
    const { claimId } = params;
    const claim = await readClaim(tx, claimId);
    if (claim.firstGiftOn === null) throw deps.refuse(409, fundraisingRefusals.claimEmpty);
    const rows = await fundraisingDb(tx)
      .selectFrom('fundraising.claim_line')
      .select((eb) => [
        'donor_party_id',
        'title',
        'first_name',
        'last_name',
        'house',
        'postcode',
        'donation_minor',
        eb.cast<string>('given_on', 'text').as('given_day'),
        'emptied_at',
      ])
      .where('claim_id', '=', claimId)
      .where('kind', '=', 'gift')
      .orderBy('given_on')
      .orderBy('id')
      .execute();
    if (rows.some((row) => row.emptied_at !== null)) {
      throw deps.refuse(409, fundraisingRefusals.claimEmptied);
    }
    const { startMonth } = await readTenant(tx);
    const lines = scheduleLines(
      rows.map((row) => ({
        donorId: row.donor_party_id,
        title: row.title ?? '',
        firstName: row.first_name ?? '',
        lastName: row.last_name ?? '',
        house: row.house ?? '',
        postcode: row.postcode,
        givenOn: row.given_day,
        donationMinor: Number(row.donation_minor),
      })),
      query.layout,
      (day) => financialYearOf(day, startMonth).startsOn,
    );
    await context.audit.record({
      action: 'fundraising.claim.downloaded',
      entityId: claimId,
      changes: {
        'fundraising.claim_line.kind': {
          after: `${String(lines.length)} lines, one for each ${query.layout}`,
        },
      },
    });
    return {
      number: claim.number,
      charityName: claim.charityName,
      firstGiftOn: claim.firstGiftOn,
      totalMinor: claim.donationsMinor,
      adjustmentMinor: claim.adjustmentMinor,
      lines,
    };
  }

  type Step =
    'fundraising.claim.sent' | 'fundraising.claim.settled' | 'fundraising.claim.stepped_back';

  async function step(
    tx: Tx,
    context: FundraisingContext,
    action: Step,
    before: Row,
    after: {
      status: ClaimStatus;
      sent_on?: string | null;
      hmrc_reference?: string | null;
      settled_on?: string | null;
      received_minor?: number | null;
      note?: string;
    },
  ): Promise<void> {
    await refused(() =>
      fundraisingDb(tx)
        .updateTable('fundraising.claim')
        .set({ ...after, updated_by: context.membership.id })
        .where('id', '=', before.id)
        .execute(),
    );
    const { note, ...kept } = after;
    await context.audit.record({
      action,
      entityId: before.id,
      changes: {
        ...Object.fromEntries(
          Object.entries(kept).map(([column, value]) => [
            `fundraising.claim.${column}`,
            { before: before[column as keyof typeof kept] ?? null, after: value },
          ]),
        ),
        ...(note === undefined || note === before.note ? {} : { 'fundraising.claim.note': {} }),
      },
    });
  }

  /**
   * Sets how long a claim's names and addresses are kept, and those on the
   * declarations it was made on: a declaration for the longest that any
   * claim needs it. With no day, as a claim goes back to a draft, a donor who
   * has been erased keeps the one they had, or nothing would ever empty them.
   */
  async function keep(tx: Tx, claimId: string, until: string | null): Promise<void> {
    const db = fundraisingDb(tx);
    await db
      .updateTable('fundraising.claim_line')
      .set({ keep_until: until })
      .where('claim_id', '=', claimId)
      .$if(until === null, (lines) =>
        lines.where((eb) =>
          eb.not(eb.fn<boolean>('party.is_erased', ['tenant_id', 'donor_party_id'])),
        ),
      )
      .execute();
    await db
      .updateTable('fundraising.declaration')
      .set((eb) => ({
        keep_until: eb
          .selectFrom('fundraising.claim_line as l')
          .select((of) => of.fn.max<string | null>('l.keep_until').as('until'))
          .whereRef('l.declaration_id', '=', 'fundraising.declaration.id'),
      }))
      .where('id', 'in', (eb) =>
        eb
          .selectFrom('fundraising.claim_line')
          .select('declaration_id')
          .where('claim_id', '=', claimId),
      )
      .execute();
  }

  async function sendClaim({
    tx,
    context,
    input: { params, body },
  }: Args<ClaimParams & { body: SentClaim }>): Promise<Claim> {
    const row = await locked(tx, params.claimId);
    if (row.status !== 'draft') throw deps.refuse(409, fundraisingRefusals.claimSent);
    const figures = (await claimFigures(tx, row.id)).get(row.id);
    const small = (await smallOnClaims(tx, row.id)).get(row.id);
    const { first = null, last = null } = figures ?? {};
    const claimed = (small?.donationsMinor ?? 0) > 0 ? small : undefined;
    const latest = [last ?? '', claimed?.last ?? ''].reduce((day, other) =>
      other > day ? other : day,
    );
    if (latest === '') throw deps.refuse(409, fundraisingRefusals.claimEmpty);
    if (body.sentOn > (await deps.today(tx)) || body.sentOn < latest) {
      throw field('sentOn', fundraisingMessages.sentOn);
    }
    if (described(row, figures, small).taxMinor < 0) {
      throw deps.refuse(409, fundraisingRefusals.claimOver);
    }
    const { startMonth } = await readTenant(tx);
    if (first !== null && claimBy(first, startMonth) < body.sentOn) {
      throw deps.refuse(409, fundraisingRefusals.claimLate);
    }
    if (claimed !== undefined) await checkSmall(deps, tx, row.id, claimed, body.sentOn);
    await step(tx, context, 'fundraising.claim.sent', row, {
      status: 'sent',
      sent_on: body.sentOn,
      hmrc_reference: body.hmrcReference,
      note: body.note,
    });
    if (last !== null) {
      const { endsOn } = financialYearOf(last, startMonth);
      await keep(tx, row.id, monthsAfter(endsOn, 12 * KEEP_YEARS));
    }
    return readClaim(tx, row.id);
  }

  async function settleClaim({
    tx,
    context,
    input: { params, body },
  }: Args<ClaimParams & { body: SettledClaim }>): Promise<Claim> {
    const row = await locked(tx, params.claimId);
    if (row.sent_on === null) throw deps.refuse(409, fundraisingRefusals.claimDraft);
    if (row.status === 'settled') throw deps.refuse(409, fundraisingRefusals.claimSettled);
    if (body.settledOn < row.sent_on || body.settledOn > (await deps.today(tx))) {
      throw field('settledOn', fundraisingMessages.settledOn);
    }
    await step(tx, context, 'fundraising.claim.settled', row, {
      status: 'settled',
      settled_on: body.settledOn,
      received_minor: body.receivedMinor,
      note: body.note,
    });
    return readClaim(tx, row.id);
  }

  async function stepClaimBack({
    tx,
    context,
    input: { params },
  }: Args<ClaimParams>): Promise<Claim> {
    const row = await locked(tx, params.claimId);
    if (row.status === 'draft') throw deps.refuse(409, fundraisingRefusals.claimDraft);
    if (row.status === 'settled') {
      await step(tx, context, 'fundraising.claim.stepped_back', row, {
        status: 'sent',
        settled_on: null,
        received_minor: null,
      });
      return readClaim(tx, row.id);
    }
    const later = await fundraisingDb(tx)
      .selectFrom('fundraising.claim')
      .select('id')
      .where('number', '>', row.number)
      .where('status', '<>', 'draft')
      .limit(1)
      .executeTakeFirst();
    if (later !== undefined) throw deps.refuse(409, fundraisingRefusals.claimLater);
    await step(tx, context, 'fundraising.claim.stepped_back', row, {
      status: 'draft',
      sent_on: null,
      hmrc_reference: null,
    });
    await keep(tx, row.id, null);
    // A gift taken out since it was sent, or that a site claimed on, was never claimed after all.
    const lines = await fundraisingDb(tx)
      .deleteFrom('fundraising.claim_line')
      .where('claim_id', '=', row.id)
      .where('kind', '=', 'gift')
      .where('gift_id', 'in', taxGoesBack(tx))
      .returning('declaration_id')
      .execute();
    await release(tx, lines);
    await dropSmallTakenOut(tx, row.id);
    return readClaim(tx, row.id);
  }

  return {
    getGiftAid,
    getClaim,
    readClaim,
    startClaim,
    deleteClaim,
    removeClaimLine,
    getSmallDonations,
    setClaimSmallDonations,
    downloadClaimSchedule,
    sendClaim,
    settleClaim,
    stepClaimBack,
  };
}
