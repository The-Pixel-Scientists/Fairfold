// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The worker's part of a payment service (ADR 0103). It reads what came in
// and what was paid out, a week at a time, and puts each payment in the
// payout that took it to the bank. Where the charity has switched it on, a
// payment from a donor known for certain becomes a gift there and then.
//
// One job works on a connection at a time. What was read before is left as
// it is, so a job that stopped half way records nothing twice.

import { currencyOf, currencySchema } from '@pixel-scientists/domain/platform';

import {
  daysAfter,
  type FundraisingAuditAction,
  type PaymentService,
} from '../../contracts/index.ts';
import {
  fundraisingDb,
  readCurrencies,
  type FundraisingDependencies,
  type Tx,
} from '../context.ts';
import { mayUse, readSettings } from '../settings.ts';
import {
  asWork,
  leaveOutReturns,
  makeGift,
  paymentWork,
  settleDeposits,
  receiptGift,
} from './decide.ts';
import { isCertain, matchPayments } from './match.ts';
import { writeReceipts, type ReceiptGift } from './receipts.ts';
import {
  ServiceFailure,
  type ServiceClient,
  type ServiceEntry,
  type ServiceKey,
  type ServicePayout,
} from './service.ts';

const SOURCE = 'fundraising.payment_source';
const PAYMENT = 'fundraising.payment';
const DEPOSIT = 'fundraising.deposit';

const DAY = 86_400_000;
/** The days one job asks a service about, so that a long history is kept as it comes in. */
const WINDOW_DAYS = 7;
/** How far back a payment that has not cleared is looked for. */
const PENDING_DAYS = 45;
/** How long a payout the service has not listed yet holds up a later one that it never will. */
const UNLISTED_DAYS = 30;
const PAYOUTS_A_JOB = 20;
/** Payments looked at together where the known donors are recorded with nobody looking. */
const ALONE_AT_ONCE = 200;
const ROWS_AT_ONCE = 500;
/** How many times in a row the service may fail to answer before the connection stops. */
const MAX_TRIES = 6;
const LONGEST_WAIT_SECONDS = 60 * 60;
/** How long a service that never says what is in a payout is given to list what came before it. */
const SETTLE_MS = DAY;

export interface ReadWork {
  readonly sourceId: string;
  readonly tries: number;
}

export interface NextRead {
  readonly work: ReadWork;
  readonly waitSeconds: number;
}

export interface ReadDependencies {
  readonly fundraising: FundraisingDependencies;
  readonly open: (kind: PaymentService, key: ServiceKey) => ServiceClient;
  /** Opens the sealed key; throws where the server no longer holds what it was sealed with. */
  readonly unseal:
    | ((
        place: { readonly tenantId: string; readonly sourceId: string },
        sealed: Buffer,
        keyVersion: number,
      ) => string)
    | undefined;
  /** Records the event with the job as its actor. */
  readonly audit: (event: {
    readonly action: FundraisingAuditAction;
    readonly entityId: string;
    readonly subjectPartyId?: string;
    readonly changes?: Record<string, { before?: unknown; after?: unknown }>;
  }) => Promise<void>;
  /** Puts a receipt in the queue, to go once the job has committed. */
  readonly queueLetter: (letterId: string) => Promise<void>;
  readonly now: () => Date;
}

/** Takes the connection for this job, unless another job has it. */
async function take(tx: Tx, sourceId: string): Promise<boolean> {
  const { taken } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('pg_try_advisory_xact_lock', [
          eb.fn('hashtextextended', [
            eb.cast(eb.val(`${SOURCE}:${sourceId}`), 'text'),
            eb.cast(eb.val(0), 'bigint'),
          ]),
        ])
        .as('taken'),
    )
    .executeTakeFirstOrThrow();
  return taken;
}

function chunks<T>(values: readonly T[]): T[][] {
  const some: T[][] = [];
  for (let start = 0; start < values.length; start += ROWS_AT_ONCE) {
    some.push(values.slice(start, start + ROWS_AT_ONCE));
  }
  return some;
}

const NOTHING_TO_SAY = new Set(['fee', 'gift_aid', 'other']);

interface Place {
  readonly id: string;
  /** Nothing taken before this day is a gift from here: those were recorded by hand. */
  readonly startOn: string;
  readonly now: Date;
  readonly kind: PaymentService;
  readonly dayOf: (at: Date) => string;
}

async function missingFrom(
  tx: Tx,
  platform: string,
  externalIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const wanted = new Set(externalIds);
  for (const some of chunks([...wanted])) {
    const known = await fundraisingDb(tx)
      .selectFrom(PAYMENT)
      .select('external_id')
      .where('platform', '=', platform)
      .where('external_id', 'in', some)
      .execute();
    for (const { external_id: id } of known) wanted.delete(id);
  }
  return wanted;
}

/**
 * Keeps what the service says happened. A payment from before the first day
 * is there only because a later payout has it, so it is not taken for a gift.
 */
async function keepEntries(tx: Tx, place: Place, entries: readonly ServiceEntry[]): Promise<void> {
  for (const some of chunks(entries)) {
    await fundraisingDb(tx)
      .insertInto(PAYMENT)
      .values((eb) =>
        some.map((entry) => {
          const takenOn = place.dayOf(entry.takenAt);
          const early = entry.kind === 'payment' && takenOn < place.startOn;
          return {
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            platform: place.kind,
            source_id: place.id,
            kind: entry.kind,
            external_id: entry.externalId,
            payment_ref: entry.paymentRef,
            // Whose the payment was says whose the refund is.
            payer_ref: entry.kind === 'payment' ? entry.payerRef : null,
            taken_at: entry.takenAt,
            taken_on: takenOn,
            amount_minor: entry.amountMinor,
            fee_minor: entry.feeMinor,
            currency: entry.currency,
            payer_name: entry.payerName,
            payer_email: entry.payerEmail,
            detail: entry.detail,
            status: NOTHING_TO_SAY.has(entry.kind) ? 'none' : early ? 'left_out' : 'waiting',
            decided_at: early ? place.now : null,
          };
        }),
      )
      .onConflict((conflict) => conflict.constraint('payment_once').doNothing())
      .execute();
  }
}

async function keepPayouts(tx: Tx, place: Place, payouts: readonly ServicePayout[]): Promise<void> {
  for (const payout of payouts) {
    // What was paid out before the first day was all taken before it too.
    if (place.dayOf(payout.madeAt) < place.startOn) continue;
    const failed = payout.status === 'failed';
    const values = {
      arrived_on: payout.arrivesOn ?? place.dayOf(payout.madeAt),
      amount_minor: payout.amountMinor,
      reference: payout.reference,
      status: payout.status,
    };
    await fundraisingDb(tx)
      .insertInto(DEPOSIT)
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        kind: 'payout',
        platform: place.kind,
        source_id: place.id,
        external_id: payout.externalId,
        made_at: payout.madeAt,
        currency: payout.currency,
        ...values,
      }))
      .onConflict((conflict) =>
        conflict
          .constraint('deposit_once')
          // Money the bank sent back never arrived, whatever was matched to it since.
          .doUpdateSet(failed ? { status: payout.status, matched_at: null } : values)
          .where((eb) =>
            eb.or(failed ? [eb.lit(true)] : [eb('fundraising.deposit.matched_at', 'is', null)]),
          )
          .where('fundraising.deposit.status', '<>', payout.status),
      )
      .execute();
  }
}

/** Puts payments in the payouts that took them to the bank. Answers whether any payouts are left. */
async function fillPayouts(
  tx: Tx,
  deps: ReadDependencies,
  place: Place,
  client: ServiceClient,
): Promise<boolean> {
  const db = fundraisingDb(tx);
  const open = await db
    .selectFrom(DEPOSIT)
    .select(['id', 'external_id', 'made_at', 'currency'])
    .where('source_id', '=', place.id)
    .where('status', '=', 'arrived')
    .where('listed_at', 'is', null)
    .orderBy('made_at')
    .orderBy('id')
    .limit(PAYOUTS_A_JOB + 1)
    .execute();
  let filled = 0;
  let unfinished = false;
  for (const { id, external_id: externalId, made_at: madeAt, currency } of open.slice(
    0,
    PAYOUTS_A_JOB,
  )) {
    if (externalId === null || madeAt === null) continue;
    const contents = await client
      .contents(externalId, (ids) => missingFrom(tx, place.kind, ids))
      .catch((error: unknown) => {
        // GoCardless lists a payout's parts for some months only.
        if (error instanceof ServiceFailure && error.problem === 'gone') return 'not_said' as const;
        throw error;
      });
    if (contents === null) continue;
    if (contents === 'not_said') {
      if (madeAt.getTime() > deps.now().getTime() - SETTLE_MS) continue;
      if (await unlistedBefore(tx, place, { id, madeAt, currency })) continue;
      await db
        .updateTable(PAYMENT)
        .set({ deposit_id: id })
        .where('source_id', '=', place.id)
        .where('deposit_id', 'is', null)
        .where('currency', '=', currency)
        .where('taken_at', '<=', madeAt)
        .execute();
    } else {
      await keepEntries(tx, place, contents.entries);
      for (const some of chunks(contents.ids)) {
        await db
          .updateTable(PAYMENT)
          .set({ deposit_id: id })
          .where('platform', '=', place.kind)
          .where('external_id', 'in', some)
          .where('deposit_id', 'is', null)
          .execute();
      }
      if (contents.more === true) {
        unfinished = true;
        // The next job goes on with it.
        break;
      }
    }
    await db.updateTable(DEPOSIT).set({ listed_at: deps.now() }).where('id', '=', id).execute();
    filled += 1;
  }
  // One the service cannot speak for yet is left for tomorrow, not asked about again and again.
  return unfinished || (open.length > PAYOUTS_A_JOB && filled > 0);
}

/**
 * Whether an earlier payout is still to be listed. What is in it would be
 * taken for part of a later one that the service says nothing about.
 */
async function unlistedBefore(
  tx: Tx,
  place: Place,
  payout: { readonly id: string; readonly madeAt: Date; readonly currency: string },
): Promise<boolean> {
  const earlier = await fundraisingDb(tx)
    .selectFrom(DEPOSIT)
    .select('id')
    .where('source_id', '=', place.id)
    .where('id', '<>', payout.id)
    .where('currency', '=', payout.currency)
    .where('status', '<>', 'failed')
    .where('listed_at', 'is', null)
    .where('made_at', '<', payout.madeAt)
    .where('made_at', '>=', new Date(place.now.getTime() - UNLISTED_DAYS * DAY))
    .limit(1)
    .executeTakeFirst();
  return earlier !== undefined;
}

/** Records the payments whose donor is known for certain. */
async function recordKnown(
  tx: Tx,
  deps: ReadDependencies,
  source: {
    readonly id: string;
    readonly method_key: string;
    readonly campaign_id: string | null;
    readonly fund_id: string | null;
    readonly receipts: boolean;
    readonly updated_by: string;
  },
): Promise<void> {
  // A way to give that was archived since is for somebody to change, not to go on using.
  if (!mayUse(await readSettings(tx), 'methods', source.method_key)) return;
  const currencies = await readCurrencies(tx);
  const campaign =
    source.campaign_id === null
      ? undefined
      : await fundraisingDb(tx)
          .selectFrom('fundraising.campaign')
          .select(['id', 'currency', 'closed_at'])
          .where('id', '=', source.campaign_id)
          .executeTakeFirst();
  const fundId =
    source.fund_id !== null &&
    (await deps.fundraising.funds(tx)).some(({ id, open }) => open && id === source.fund_id)
      ? source.fund_id
      : null;
  let after: string | undefined;
  for (;;) {
    // One that somebody is deciding at this moment is theirs, and is left out.
    let query = paymentWork(tx)
      .where('source_id', '=', source.id)
      .where('status', '=', 'waiting')
      .where('kind', '=', 'payment')
      .where('currency', 'in', [...currencies]);
    if (after !== undefined) query = query.where('id', '>', after);
    const rows = (
      await query.orderBy('id').limit(ALONE_AT_ONCE).forUpdate().skipLocked().execute()
    ).map(asWork);
    const matches = await matchPayments(deps.fundraising, tx, rows);
    const toReceipt: ReceiptGift[] = [];
    for (const payment of rows) {
      const match = matches.get(payment.id);
      if (match === undefined || !isCertain(match, payment)) continue;
      const gift = {
        donorId: match.donor?.id ?? null,
        promiseId: match.promiseId,
        campaignId:
          campaign?.closed_at === null && campaign.currency === payment.currency
            ? campaign.id
            : null,
        fundId,
        methodKey: source.method_key,
        claimedThere: false,
      };
      const giftId = await makeGift(tx, payment, gift, {
        membershipId: source.updated_by,
        audit: { record: deps.audit },
        alone: true,
      });
      if (source.receipts) toReceipt.push(receiptGift(payment, gift, giftId));
    }
    await writeReceipts(deps.fundraising, tx, toReceipt, {
      membershipId: source.updated_by,
      audit: deps.audit,
      queue: deps.queueLetter,
    });
    after = rows.at(-1)?.id;
    if (rows.length < ALONE_AT_ONCE) return;
  }
}

/** Where a job starts to read, as a time. */
function roundFrom(
  source: { readonly read_to: Date | null; readonly pending_since: Date | null },
  begins: boolean,
  client: ServiceClient,
  now: Date,
): number {
  if (source.read_to === null) return 0;
  const last = source.read_to.getTime();
  if (!begins) return last;
  const pending = Math.max(
    source.pending_since?.getTime() ?? last,
    now.getTime() - PENDING_DAYS * DAY,
  );
  return Math.min(last - client.overlapDays * DAY, pending);
}

export async function readService(
  tx: Tx,
  deps: ReadDependencies,
  work: ReadWork,
): Promise<'missing' | readonly NextRead[]> {
  const db = fundraisingDb(tx);
  const { sourceId } = work;
  if (!(await take(tx, sourceId))) return [{ work, waitSeconds: 30 }];
  const source = await db
    .selectFrom(SOURCE)
    .select((eb) => [
      'id',
      'tenant_id',
      'kind',
      'account_name',
      'sealed_secret',
      'key_version',
      'practice',
      'status',
      eb.cast<string>('start_on', 'text').as('start_on'),
      'method_key',
      'campaign_id',
      'fund_id',
      'records_known',
      'receipts',
      'updated_by',
      'read_to',
      'checked_at',
      'pending_since',
      'made_up',
    ])
    .where('id', '=', sourceId)
    .executeTakeFirst();
  if (source === undefined) return 'missing';
  if (source.status === 'ended' || source.status === 'stopped') return [];
  if (source.made_up) return [];

  const secretOf = (): string => {
    if (source.sealed_secret === null || source.key_version === null || deps.unseal === undefined) {
      throw new ServiceFailure('no_secret', 'stops');
    }
    try {
      return deps.unseal(
        { tenantId: source.tenant_id, sourceId },
        Buffer.from(source.sealed_secret),
        source.key_version,
      );
    } catch {
      throw new ServiceFailure('no_secret', 'stops');
    }
  };

  const again = (waitSeconds = 0): NextRead => ({ work: { sourceId, tries: 0 }, waitSeconds });

  try {
    const kind = source.kind as PaymentService;
    const client = deps.open(kind, {
      accountName: source.account_name ?? '',
      secret: secretOf(),
      practice: source.practice,
    });
    const now = deps.now();
    const place: Place = {
      id: sourceId,
      kind,
      startOn: source.start_on,
      now,
      dayOf: await deps.fundraising.dayOf(tx),
    };
    const missing = (ids: readonly string[]) => missingFrom(tx, kind, ids);
    const start = new Date(`${source.start_on}T00:00:00Z`);
    // The last job got as far as the present, so this one begins another round. It starts a
    // little earlier, for what the service adds late. A round goes on exactly where it stopped.
    const begins = source.read_to?.getTime() === source.checked_at?.getTime();
    const from = new Date(Math.max(start.getTime(), roundFrom(source, begins, client, now)));
    const end = new Date(Math.min(now.getTime(), from.getTime() + WINDOW_DAYS * DAY));
    const { entries, payouts, reached, pendingSince } = await client.read(from, end, missing);
    await keepEntries(tx, place, usable(entries));
    await keepPayouts(tx, place, usable(payouts));
    const readTo = reached ?? end;
    const caughtUp = readTo >= now;
    const pending = [begins ? null : source.pending_since, pendingSince].flatMap(
      (since) => since?.getTime() ?? [],
    );
    if (caughtUp) {
      const waiting = await db
        .selectFrom(DEPOSIT)
        .select((eb) => eb.cast<string | null>(eb.fn.min('arrived_on'), 'text').as('first'))
        .where('source_id', '=', sourceId)
        .where('status', '=', 'coming')
        .executeTakeFirst();
      // From a little before it was last asked, or from the oldest payout still on its way.
      const recent =
        source.checked_at === null
          ? source.start_on
          : daysAfter(source.checked_at.toISOString().slice(0, 10), -WINDOW_DAYS);
      const first = waiting?.first ?? recent;
      const since = first < recent ? first : recent;
      await keepPayouts(
        tx,
        place,
        usable(await client.payouts(since < source.start_on ? source.start_on : since)),
      );
    }
    const more = caughtUp && (await fillPayouts(tx, deps, place, client));
    await leaveOutReturns(tx);
    if (caughtUp && source.records_known && !source.practice) {
      await recordKnown(tx, deps, source);
    }
    await settleDeposits(tx);
    await db
      .updateTable(SOURCE)
      .set({
        status: 'working',
        problem: null,
        read_to: readTo,
        pending_since: pending.length === 0 ? null : new Date(Math.min(...pending)),
        ...(caughtUp ? { checked_at: now } : {}),
      })
      .where('id', '=', sourceId)
      .where('status', 'in', ['new', 'working'])
      .execute();
    return caughtUp && !more ? [] : [again()];
  } catch (error) {
    if (!(error instanceof ServiceFailure)) throw error;
    const tries = work.tries + 1;
    if (error.then === 'later' && (error.problem === 'busy' || tries < MAX_TRIES)) {
      const busy = error.problem === 'busy';
      const waitSeconds = Math.min(
        LONGEST_WAIT_SECONDS,
        busy ? error.waitSeconds : 60 * 4 ** work.tries,
      );
      return [{ work: { sourceId, tries: busy ? work.tries : tries }, waitSeconds }];
    }
    const problem =
      error.problem === 'gone' || error.problem === 'busy' || error.problem === 'too_much'
        ? 'unreadable'
        : error.problem;
    const { numUpdatedRows: stopped } = await db
      .updateTable(SOURCE)
      .set({ status: 'stopped', problem })
      .where('id', '=', sourceId)
      .where('status', 'in', ['new', 'working'])
      .where('sealed_secret', 'is not distinct from', source.sealed_secret)
      .executeTakeFirst();
    // Somebody entered another key, or disconnected it, while this one was being tried.
    if (stopped === 0n) return [again()];
    await deps.audit({
      action: 'fundraising.payment_source.stopped',
      entityId: sourceId,
      changes: {
        [`${SOURCE}.status`]: { before: source.status, after: 'stopped' },
        [`${SOURCE}.problem`]: { after: problem },
      },
    });
    return [];
  }
}

/** Those in a currency Fairfold knows. A service can hold others, such as a cryptocurrency. */
const usable = <T extends { readonly currency: string }>(rows: readonly T[]): T[] =>
  rows.flatMap((row) =>
    currencySchema.safeParse(row.currency).success
      ? [{ ...row, currency: currencyOf(row.currency) }]
      : [],
  );

/** How long a payment that was not a gift still says who paid, for somebody who changes their mind. */
const FORGET_AFTER_DAYS = 90;

/** Empties who paid on payments that somebody said were not gifts a while ago. */
export async function forgetPayers(tx: Tx, now: Date): Promise<void> {
  await fundraisingDb(tx)
    .updateTable(PAYMENT)
    .set({ payer_name: '', payer_email: '', payer_ref: null, detail: '' })
    .where('status', '=', 'left_out')
    .where('decided_at', '<', new Date(now.getTime() - FORGET_AFTER_DAYS * DAY))
    .where((eb) =>
      eb.or([
        eb('payer_name', '<>', ''),
        eb('payer_email', '<>', ''),
        eb('payer_ref', 'is not', null),
        eb('detail', '<>', ''),
      ]),
    )
    .execute();
}

/** The connections to read tonight: every one that has not stopped or ended. */
export async function sourcesToRead(tx: Tx): Promise<readonly string[]> {
  const rows = await fundraisingDb(tx)
    .selectFrom(SOURCE)
    .select('id')
    .where('status', 'in', ['new', 'working'])
    .orderBy('id')
    .execute();
  return rows.map(({ id }) => id);
}
