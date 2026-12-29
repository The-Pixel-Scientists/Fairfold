// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A giving site's file, read in the browser (ADR 0103). Each row becomes a
// payment to check, unless it is here already. Where the file names the
// payout a row was in, the payout is made up of its rows, and what they come
// to after fees is what the bank statement shows. Where a file holds only
// part of a payout, a later one adds the rest until it is matched.

import {
  entryIdOf,
  fullIdOf,
  fundraisingMessages,
  fundraisingRefusals,
  isUnnamedPayout,
  paidInByHand,
  payoutIsAnother,
  payoutIsSettled,
  type FilePlatform,
  type PaymentFile,
  type PaymentFileKind,
  type PaymentFileList,
  type PaymentFileRow,
  type PaymentFileTaken,
  type PaymentKind,
  wentOut,
} from '../../contracts/index.ts';
import {
  fieldProblem,
  fundraisingDb,
  oneAtATime,
  iso,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from '../context.ts';
import { checkMoney } from '../money.ts';
import { mayUse, readSettings } from '../settings.ts';
import { leaveOutReturns, settleDeposits } from './decide.ts';
import { barClaimedThere } from './site-aid.ts';

const FILES_SHOWN = 20;

interface Entry {
  readonly id: string;
  /** What it is called where no payout is known for it. */
  readonly plainId: string;
  readonly kind: PaymentKind;
  readonly about: string;
  readonly takenOn: string;
  /** Below zero for money that went back. */
  readonly amountMinor: number;
  readonly feeMinor: number;
  readonly payerName: string;
  readonly payerEmail: string;
  readonly detail: string;
  readonly payout: PaymentFileRow['payout'];
  /** Whether the site leaves its Gift Aid to the charity. */
  readonly left: boolean;
}

const KINDS: Readonly<Record<PaymentFileKind, PaymentKind>> = {
  payment: 'payment',
  refund: 'refund',
  dispute: 'dispute',
  dispute_won: 'dispute_won',
  gift_aid: 'gift_aid',
  gift_aid_back: 'gift_aid',
  other_in: 'other',
  other_out: 'other',
};

/** What a row says happened: the payment, and any Gift Aid that came with it. */
export function entriesOf(platform: FilePlatform, row: PaymentFileRow): Entry[] {
  const named = row.kind === 'payment';
  const one: Entry = {
    id: fullIdOf(platform, row.kind, row),
    plainId: entryIdOf(platform, row.kind, row),
    kind: KINDS[row.kind],
    about: row.about ?? row.reference,
    takenOn: row.takenOn,
    amountMinor: wentOut(row.kind) ? -row.amountMinor : row.amountMinor,
    feeMinor: row.feeMinor,
    payerName: named ? row.payerName : '',
    payerEmail: named ? row.payerEmail : '',
    detail: named ? row.detail : '',
    payout: row.payout,
    left: row.giftAidLeft,
  };
  if (row.giftAidMinor === 0 || !named) return [one];
  return [
    one,
    {
      ...one,
      id: entryIdOf(platform, 'gift_aid', row),
      plainId: entryIdOf(platform, 'gift_aid', row),
      kind: 'gift_aid',
      amountMinor: row.giftAidMinor,
      feeMinor: 0,
      payerName: '',
      payerEmail: '',
      detail: '',
    },
  ];
}

/** The payouts some entries were in, each with what reached the bank and the last day named for it. */
export function payoutsOf(
  entries: readonly Entry[],
): { id: string; arrivedOn: string; amountMinor: number }[] {
  const payouts = new Map<string, { id: string; arrivedOn: string; amountMinor: number }>();
  for (const { payout, amountMinor, feeMinor } of entries) {
    if (payout === null) continue;
    const had = payouts.get(payout.reference);
    payouts.set(payout.reference, {
      id: payout.reference,
      arrivedOn: had === undefined || payout.on > had.arrivedOn ? payout.on : had.arrivedOn,
      amountMinor: (had?.amountMinor ?? 0) + amountMinor - feeMinor,
    });
  }
  return [...payouts.values()];
}

export function paymentFileHandlers(deps: FundraisingDependencies) {
  const refuse = (reason: keyof typeof fundraisingRefusals) =>
    deps.refuse(409, fundraisingRefusals[reason]);
  const field = fieldProblem(deps);

  async function takePaymentFile({
    tx,
    context,
    input: { body },
  }: Args<{ body: PaymentFile }>): Promise<PaymentFileTaken> {
    const db = fundraisingDb(tx);
    const { platform } = body;
    // The same file taken in from two windows is here already for the second.
    await oneAtATime(tx, `payment_file.${platform}`);
    if (!mayUse(await readSettings(tx), 'methods', body.methodKey)) {
      throw field('methodKey', fundraisingMessages.method);
    }
    await checkMoney(deps, tx, body, null);
    const today = await deps.today(tx);
    const late = body.rows.findIndex(
      ({ takenOn, payout }) => takenOn > today || (payout !== null && payout.on > today),
    );
    if (late !== -1) {
      throw field(`rows.${String(late)}.takenOn`, fundraisingMessages.receivedOn);
    }

    const entries = await onTheirOwnDays(
      tx,
      platform,
      body.rows.flatMap((row) => entriesOf(platform, row)),
    );
    if (new Set(entries.map(({ id }) => id)).size !== entries.length) {
      throw field('rows', fundraisingMessages.fileRepeats);
    }
    const here = await readHere(tx, platform, entries);
    if ([...here.values()].some(({ currency }) => currency !== body.currency)) {
      throw refuse('fileCurrency');
    }
    const fresh = entries.filter(({ id }) => !here.has(id));
    // A later file can say which payout took a payment that an earlier one had no payout for.
    const paidOut = entries.flatMap((entry) => {
      const payment = here.get(entry.id);
      return entry.payout !== null &&
        payment !== undefined &&
        payment.import_id !== null &&
        payment.deposit_id === null &&
        Number(payment.amount_minor) === entry.amountMinor
        ? [{ ...entry, paymentId: payment.id }]
        : [];
    });
    const taken = fresh.length + paidOut.length;
    if (taken === 0) throw refuse('fileTaken');

    await refuseWhatWasPaidIn(
      tx,
      paidOut.flatMap(({ id }) => here.get(id)?.gift_id ?? []),
    );
    const payouts = payoutsOf([...fresh, ...paidOut]);
    const addTo = await openPayouts(tx, body, payouts);

    const importOf = async (rows: readonly Entry[], claims: boolean): Promise<string> => {
      const { id } = await db
        .insertInto('fundraising.gift_import')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          file_name: body.fileName,
          gifts: Math.min(rows.length, body.rows.length),
          platform,
          method_key: body.methodKey,
          campaign_id: body.campaignId,
          fund_id: body.fundId,
          claims_gift_aid: claims,
          receipts: body.receipts,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      return id;
    };
    // Those whose Gift Aid the site left to the charity are kept apart, because the file says who claims.
    const left = body.claimsGiftAid ? fresh.filter((entry) => entry.left) : [];
    const claimed = [...fresh.filter((entry) => !left.includes(entry)), ...paidOut];
    const id = await importOf(
      claimed.length === 0 ? left : claimed,
      claimed.length === 0 ? false : body.claimsGiftAid,
    );
    const leftId = left.length > 0 && claimed.length > 0 ? await importOf(left, false) : id;

    const depositIds = new Map([
      ...addTo,
      ...(await addPayouts(
        tx,
        context.membership.id,
        body,
        payouts.filter((payout) => !addTo.has(payout.id)),
      )),
    ]);
    const depositOf = ({ payout }: Entry): string | null =>
      payout === null ? null : (depositIds.get(payout.reference) ?? null);
    if (fresh.length > 0) {
      await db
        .insertInto('fundraising.payment')
        .values((eb) =>
          fresh.map((entry) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            platform,
            import_id: left.includes(entry) ? leftId : id,
            kind: entry.kind,
            external_id: entry.id,
            payment_ref: entry.about,
            taken_on: entry.takenOn,
            amount_minor: entry.amountMinor,
            fee_minor: entry.feeMinor,
            currency: body.currency,
            payer_name: entry.payerName,
            payer_email: entry.payerEmail,
            detail: entry.detail,
            status: entry.kind === 'gift_aid' || entry.kind === 'other' ? 'none' : 'waiting',
            deposit_id: depositOf(entry),
          })),
        )
        .execute();
    }
    for (const entry of paidOut) {
      await db
        .updateTable('fundraising.payment')
        .set({ deposit_id: depositOf(entry), fee_minor: entry.feeMinor })
        .where('id', '=', entry.paymentId)
        .execute();
    }
    await barClaimedThere(
      deps,
      tx,
      context,
      platform,
      fresh.flatMap(({ kind, about, amountMinor }) =>
        kind === 'gift_aid' && amountMinor > 0 ? about : [],
      ),
    );
    await leaveOutReturns(tx);
    await settleDeposits(tx);
    await context.audit.record({
      action: 'fundraising.payments.imported',
      entityId: id,
      changes: {
        'fundraising.gift_import.platform': { after: platform },
        'fundraising.gift_import.gifts': { after: Math.min(taken, body.rows.length) },
      },
    });
    return { ...(await readPaymentFile(tx, id)), taken: Math.min(taken, body.rows.length) };
  }

  /**
   * JustGiving gives a refund the day of the donation and no day of its own.
   * It went back when it left the bank, so it has the day of its payout.
   */
  async function onTheirOwnDays(
    tx: Tx,
    platform: FilePlatform,
    entries: readonly Entry[],
  ): Promise<Entry[]> {
    const isBack = ({ kind }: Entry) => kind === 'refund' || kind === 'dispute';
    const about = entries.filter(isBack).map((entry) => entry.about);
    if (about.length === 0) return [...entries];
    const paid = await fundraisingDb(tx)
      .selectFrom('fundraising.payment')
      .select((eb) => ['external_id', eb.cast<string>('taken_on', 'text').as('taken_on')])
      .where('platform', '=', platform)
      .where('kind', '=', 'payment')
      .where('external_id', 'in', [...new Set(about)])
      .execute();
    const given = new Map([
      ...entries.flatMap(({ kind, id, takenOn }) =>
        kind === 'payment' ? [[id, takenOn] as const] : [],
      ),
      ...paid.map((payment) => [payment.external_id, payment.taken_on] as const),
    ]);
    return entries.map((entry) =>
      isBack(entry) &&
      entry.payout !== null &&
      entry.payout.on > entry.takenOn &&
      given.get(entry.about) === entry.takenOn
        ? { ...entry, takenOn: entry.payout.on }
        : entry,
    );
  }

  /**
   * The entries that are here already, each by its id in this file. A refund
   * is known by its payout too, and one file can name the payout where
   * another did not. Two of the same size are never taken for one while
   * their payouts differ.
   */
  async function readHere(tx: Tx, platform: FilePlatform, entries: readonly Entry[]) {
    const ids = [...new Set(entries.flatMap(({ id, plainId }) => [id, plainId]))];
    const rows = await fundraisingDb(tx)
      .selectFrom('fundraising.payment as p')
      .leftJoin('fundraising.deposit as d', 'd.id', 'p.deposit_id')
      .select((eb) => [
        'p.id',
        'p.external_id',
        'p.import_id',
        'p.deposit_id',
        'p.amount_minor',
        'p.currency',
        'p.gift_id',
        'd.external_id as payout',
        eb.cast<string | null>('d.arrived_on', 'text').as('arrived_on'),
      ])
      .where('p.platform', '=', platform)
      .where((eb) =>
        eb.or([
          eb('p.external_id', 'in', ids),
          eb.and([
            eb('p.payment_ref', 'in', [...new Set(entries.map(({ about }) => about))]),
            eb('p.kind', 'not in', ['payment']),
          ]),
        ]),
      )
      .orderBy('p.id')
      .forUpdate('p')
      .execute();
    const found = new Map<string, (typeof rows)[number]>();
    const used = new Set<string>();
    const take = (entry: Entry, row: (typeof rows)[number] | undefined) => {
      if (row === undefined) return;
      found.set(entry.id, row);
      used.add(row.id);
    };
    for (const entry of entries) {
      take(
        entry,
        rows.find((row) => row.external_id === entry.id),
      );
    }
    for (const entry of entries) {
      if (found.has(entry.id)) continue;
      const { payout, plainId } = entry;
      // These are kept under one id whatever payout they were in, and a refund's begins with it.
      if (entry.kind === 'payment' || (entry.kind === 'gift_aid' && entry.amountMinor > 0))
        continue;
      take(
        entry,
        rows.find((row) =>
          used.has(row.id)
            ? false
            : payout === null || isUnnamedPayout(payout.reference)
              ? row.external_id.startsWith(`${plainId}/`)
              : row.external_id === plainId &&
                (row.payout === null ||
                  row.payout === payout.reference ||
                  (isUnnamedPayout(row.payout) && row.arrived_on === payout.on)),
        ),
      );
    }
    return found;
  }

  /**
   * A gift that somebody paid in by hand has reached the bank already. A
   * payout with it in too would bring it there twice.
   */
  async function refuseWhatWasPaidIn(tx: Tx, giftIds: readonly string[]): Promise<void> {
    let look = giftIds;
    while (look.length > 0) {
      const gifts = await fundraisingDb(tx)
        .selectFrom('fundraising.gift as g')
        .select(['g.replaces_id', 'g.deposit_id'])
        .where('g.id', 'in', [...look])
        .orderBy('g.id')
        // Somebody may be paying one in at this moment.
        .forUpdate()
        .execute();
      const paidIn = gifts.flatMap((gift) => gift.deposit_id ?? []);
      if (paidIn.length > 0) {
        const slip = await fundraisingDb(tx)
          .selectFrom('fundraising.deposit')
          .select((eb) => ['reference', eb.cast<string>('arrived_on', 'text').as('arrived_on')])
          .where('id', 'in', paidIn)
          .orderBy('arrived_on')
          .orderBy('id')
          .limit(1)
          .executeTakeFirstOrThrow();
        throw deps.refuse(409, paidInByHand(slip.reference, slip.arrived_on));
      }
      // What is left of one that was given back in part stands in place of the one paid in.
      look = gifts.flatMap((gift) => gift.replaces_id ?? []);
    }
  }

  /** Adds to the payouts that an earlier file had only part of, and says which they are. */
  async function openPayouts(
    tx: Tx,
    { platform, currency }: PaymentFile,
    payouts: ReturnType<typeof payoutsOf>,
  ): Promise<ReadonlyMap<string, string>> {
    if (payouts.length === 0) return new Map();
    const db = fundraisingDb(tx);
    const known = await db
      .selectFrom('fundraising.deposit')
      .select((eb) => [
        'id',
        'external_id',
        'source_id',
        'matched_at',
        'currency',
        'amount_minor',
        eb.cast<string>('arrived_on', 'text').as('arrived_on'),
      ])
      .where('platform', '=', platform)
      .where(
        'external_id',
        'in',
        payouts.map(({ id }) => id),
      )
      .orderBy('id')
      .forUpdate()
      .execute();
    for (const deposit of known) {
      const more = payouts.find(({ id }) => id === deposit.external_id);
      if (more === undefined) continue;
      if (deposit.source_id !== null || deposit.currency !== currency) {
        throw deps.refuse(409, payoutIsAnother(more.id));
      }
      if (deposit.matched_at !== null) {
        // An earlier file had only part of it, so what it came to then was never the whole.
        if (await deps.sentToAccounts(tx, deposit.id)) {
          throw deps.refuse(409, payoutIsSettled(more.id));
        }
        await db
          .updateTable('fundraising.deposit')
          .set({ matched_at: null })
          .where('id', '=', deposit.id)
          .execute();
      }
      await db
        .updateTable('fundraising.deposit')
        .set({
          amount_minor: Number(deposit.amount_minor) + more.amountMinor,
          arrived_on: more.arrivedOn > deposit.arrived_on ? more.arrivedOn : deposit.arrived_on,
        })
        .where('id', '=', deposit.id)
        .execute();
    }
    return new Map(known.map(({ id, external_id: payout }) => [payout ?? '', id]));
  }

  async function addPayouts(
    tx: Tx,
    membershipId: string,
    { platform, currency }: PaymentFile,
    payouts: ReturnType<typeof payoutsOf>,
  ): Promise<ReadonlyMap<string, string>> {
    if (payouts.length === 0) return new Map();
    const rows = await fundraisingDb(tx)
      .insertInto('fundraising.deposit')
      .values((eb) =>
        payouts.map((payout) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          kind: 'payout',
          platform,
          external_id: payout.id,
          arrived_on: payout.arrivedOn,
          amount_minor: payout.amountMinor,
          currency,
          reference: payout.id,
          status: 'arrived',
          listed_at: eb.fn<Date>('now', []),
          created_by: membershipId,
        })),
      )
      .returning(['id', 'external_id'])
      .execute();
    return new Map(rows.map((row) => [row.external_id ?? '', row.id]));
  }

  const files = (tx: Tx) =>
    fundraisingDb(tx)
      .selectFrom('fundraising.gift_import')
      .select(['id', 'file_name', 'platform', 'gifts', 'created_at'])
      .where('platform', 'is not', null);

  const fileOf = (
    row: Awaited<ReturnType<ReturnType<typeof files>['execute']>>[number],
  ): PaymentFileTaken => ({
    id: row.id,
    fileName: row.file_name,
    platform: row.platform as FilePlatform,
    taken: row.gifts,
    at: iso(row.created_at),
  });

  async function readPaymentFile(tx: Tx, importId: string): Promise<PaymentFileTaken> {
    const row = await files(tx).where('id', '=', importId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return fileOf(row);
  }

  async function listPaymentFiles({ tx }: Args<unknown>): Promise<PaymentFileList> {
    const rows = await files(tx)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(FILES_SHOWN)
      .execute();
    return { files: rows.map(fileOf) };
  }

  return { takePaymentFile, readPaymentFile, listPaymentFiles };
}
