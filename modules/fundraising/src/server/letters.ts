// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Thank-yous. The list is every donor with a gift nobody has thanked them
// for. A member chooses who, how and in what words. An email is a row first
// and the worker sends it once the request commits, reading the address
// then (ADR 0033): the row never holds one, and what happened is recorded
// on it. An email that did not go puts its gifts back on the list (thanking.ts).

import { currencyOf } from '@pixel-scientists/domain/platform';

import {
  daysAfter,
  fundraisingMessages,
  fundraisingRefusals,
  THANKS_PAGE_SIZE,
  type Letter,
  type LetterFilter,
  type LetterList,
  type LetterRow,
  type LetterWay,
  type ThanksFilter,
  type ThanksList,
  type ThankInput,
  type ToThank,
} from '../contracts/index.ts';
import {
  fieldProblem,
  fundraisingDb,
  iso,
  matches,
  pageOf,
  present,
  readTenant,
  shownPage,
  staffOf,
  supporterOf,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';
import { campaignNames } from './gifts.ts';
import { readSettings } from './settings.ts';
import { lostBefore, NOT_SENT, statusOf, stillThanks, thankingLetters } from './thanking.ts';

export interface LetterParams {
  readonly params: { readonly letterId: string };
}

/**
 * The gifts someone should still be thanked for: the same ones as the Gifts
 * page's "Not thanked yet", read without working out where each stands for
 * Gift Aid, which is most of what that page's query costs.
 */
function giftsToThank(tx: Tx) {
  const db = fundraisingDb(tx);
  return (
    db
      .selectFrom('fundraising.gift as g')
      .where('g.status', '=', 'recorded')
      .where('g.thanks_wanted', '=', true)
      .where('g.donor_party_id', 'is not', null)
      // Nobody writes to thank someone who left it in their will.
      .where('g.legacy_id', 'is', null)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('fundraising.letter_gift as t')
              .innerJoin(thankingLetters(db).as('l'), 'l.id', 't.letter_id')
              .select('t.id')
              .whereRef('t.gift_id', '=', 'g.id')
              .where(stillThanks),
          ),
        ),
      )
  );
}

/** Every gift not thanked for, by donor, the longest wait first. */
export async function waitingForThanks(deps: FundraisingDependencies, tx: Tx, donor?: string) {
  let query = giftsToThank(tx);
  if (donor !== undefined) query = query.where('g.donor_party_id', '=', donor);
  const rows = await query
    .select((eb) => [
      'g.id',
      'g.donor_party_id',
      eb.cast<string>('g.received_on', 'text').as('received_day'),
      'g.amount_minor',
      'g.currency',
      'g.campaign_id',
    ])
    .orderBy('g.received_on')
    .orderBy('g.id')
    .execute();
  const byDonor = new Map<string, typeof rows>();
  for (const row of rows) {
    if (row.donor_party_id === null) continue;
    const own = byDonor.get(row.donor_party_id) ?? [];
    own.push(row);
    byDonor.set(row.donor_party_id, own);
  }
  // Nobody is left to thank once a donor is erased.
  const known = await deps.supporters(tx, [...byDonor.keys()]);
  return new Map([...byDonor].filter(([id]) => known.has(id)));
}

/** How many donors that list holds, and how many of them were waiting before a day. */
export async function countToThank(
  deps: FundraisingDependencies,
  tx: Tx,
  lateBefore: string,
): Promise<{ readonly donors: number; readonly late: number }> {
  const rows = await giftsToThank(tx)
    .select((eb) => [
      'g.donor_party_id',
      eb.cast<string>(eb.fn.min('g.received_on'), 'text').as('first'),
    ])
    .groupBy('g.donor_party_id')
    .execute();
  const known = await deps.supporters(tx, present(rows.map((row) => row.donor_party_id)));
  const waiting = rows.filter(({ donor_party_id: id }) => id !== null && known.has(id));
  return {
    donors: waiting.length,
    late: waiting.filter(({ first }) => first < lateBefore).length,
  };
}

/** Letters that did not go, and whose gifts nobody has thanked for since. */
export function notSent(tx: Tx) {
  const db = fundraisingDb(tx);
  return db
    .selectFrom('fundraising.letter as l')
    .select('l.id')
    .where((eb) =>
      eb.or([
        eb('l.status', 'in', NOT_SENT),
        eb.and([eb('l.status', '=', 'waiting'), eb('l.created_at', '<', lostBefore())]),
      ]),
    )
    .where('l.thanks', '=', true)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('fundraising.letter_gift as t')
          .innerJoin('fundraising.gift as g', 'g.id', 't.gift_id')
          .select('t.id')
          .whereRef('t.letter_id', '=', 'l.id')
          .where('g.status', '=', 'recorded')
          .where((inner) =>
            inner.not(
              inner.exists(
                inner
                  .selectFrom('fundraising.letter_gift as o')
                  .innerJoin(thankingLetters(db).as('l'), 'l.id', 'o.letter_id')
                  .select('o.id')
                  .whereRef('o.gift_id', '=', 't.gift_id')
                  .where(stillThanks),
              ),
            ),
          ),
      ),
    );
}

const letters = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.letter')
    .select((eb) => [
      'id',
      'donor_party_id',
      'way',
      'status',
      'subject',
      'receipt_for',
      eb.cast<string>('sent_on', 'text').as('sent_on'),
      'created_by',
      'created_at',
      eb
        .selectFrom('fundraising.letter_gift as t')
        .select((of) => of.fn.countAll<string>().as('gifts'))
        .whereRef('t.letter_id', '=', 'fundraising.letter.id')
        .as('gifts'),
    ]);

type Row = Awaited<ReturnType<ReturnType<typeof letters>['execute']>>[number];

async function describeLetters(
  deps: FundraisingDependencies,
  tx: Tx,
  rows: readonly Row[],
): Promise<LetterRow[]> {
  const names = await deps.supporters(tx, present(rows.map((row) => row.donor_party_id)));
  const staff = await deps.memberNames(tx, present(rows.map((row) => row.created_by)));
  return rows.map((row) => ({
    id: row.id,
    donor: supporterOf(names, row.donor_party_id),
    way: row.way as LetterWay,
    status: statusOf(row),
    subject: row.subject,
    sentOn: row.sent_on,
    gifts: Number(row.gifts ?? 0),
    receipt: row.receipt_for !== null,
    by: staffOf(staff, row.created_by),
  }));
}

/** A donor's latest letters. */
export async function latestLetters(
  deps: FundraisingDependencies,
  tx: Tx,
  donorId: string,
  limit: number,
): Promise<LetterRow[]> {
  const rows = await letters(tx)
    .where('donor_party_id', '=', donorId)
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .limit(limit)
    .execute();
  return describeLetters(deps, tx, rows);
}

export function letterHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);

  async function listThanks({ tx, input }: Args<{ query: ThanksFilter }>): Promise<ThanksList> {
    const { q, show, donor, page } = input.query;
    const { thankDays } = await readSettings(tx);
    const lateBefore = daysAfter(await deps.today(tx), -thankDays);
    const waiting = await waitingForThanks(deps, tx, donor);
    const donors = [...waiting.keys()];
    const names = await deps.supporters(tx, donors);
    const people = await deps.people(tx, donors);
    const given =
      donors.length === 0
        ? []
        : await fundraisingDb(tx)
            .selectFrom('fundraising.gift')
            .select((eb) => ['donor_party_id', eb.fn.countAll<string>().as('gifts')])
            .where('status', '=', 'recorded')
            .where('donor_party_id', 'in', donors)
            .groupBy('donor_party_id')
            .execute();
    const gifts = new Map(given.map((row) => [row.donor_party_id, Number(row.gifts)]));
    const found = [...waiting].flatMap(([id, own]) => {
      const reachable = (people.get(id) ?? []).filter(({ canEmail }) => canEmail);
      const late = (own[0]?.received_day ?? '') < lateBefore;
      const first = gifts.get(id) === own.length;
      if (q !== '' && !matches(q, names.get(id)?.name)) return [];
      if (show === 'late' && !late) return [];
      if (show === 'first' && !first) return [];
      if (show === 'email' && reachable.length === 0) return [];
      if (show === 'print' && reachable.length > 0) return [];
      return [{ id, own, reachable, late, first }];
    });
    const { rows, page: shown } = pageOf(found, page, THANKS_PAGE_SIZE);
    const campaigns = await campaignNames(
      tx,
      rows.flatMap(({ own }) => own.map((gift) => gift.campaign_id)),
    );
    const greetings = await deps.greetings(
      tx,
      rows.map(({ id }) => id),
    );
    return {
      donors: rows.map(({ id, own, reachable, late, first }): ToThank => {
        const name = supporterOf(names, id);
        return {
          donor: name,
          greeting: greetings.get(id) ?? name.name,
          gifts: own.map((gift) => ({
            id: gift.id,
            receivedOn: gift.received_day,
            amountMinor: Number(gift.amount_minor),
            currency: currencyOf(gift.currency),
            campaign:
              gift.campaign_id === null ? null : (campaigns.get(gift.campaign_id)?.name ?? null),
          })),
          late,
          first,
          people: reachable.map(({ id: personId, name: person }) => ({
            id: personId,
            name: person,
          })),
        };
      }),
      total: found.length,
      page: shown,
      pageSize: THANKS_PAGE_SIZE,
      organisation: (await readTenant(tx)).name,
    };
  }

  async function thankDonors({
    tx,
    context,
    input: { body },
  }: Args<{ body: ThankInput }>): Promise<{ letters: number; gifts: number }> {
    const db = fundraisingDb(tx);
    const wanted = body.letters.flatMap(({ giftIds }) => giftIds);
    if (new Set(wanted).size !== wanted.length) {
      throw field('letters', fundraisingMessages.thankGifts);
    }
    // Held until the letters are written, so two people cannot thank for one gift.
    const gifts = await db
      .selectFrom('fundraising.gift')
      .select(['id', 'donor_party_id'])
      .where('id', 'in', wanted)
      .where('status', '=', 'recorded')
      .orderBy('id')
      .forUpdate()
      .execute();
    const donorOf = new Map(gifts.map((gift) => [gift.id, gift.donor_party_id]));
    body.letters.forEach(({ donorId, giftIds }, index) => {
      if (giftIds.some((id) => donorOf.get(id) !== donorId)) {
        throw field(`letters.${String(index)}.giftIds`, fundraisingMessages.thankGifts);
      }
    });
    // An email being sent this moment is waited for, and then counts as thanks.
    await db
      .selectFrom('fundraising.letter')
      .select('id')
      .where('id', 'in', (eb) =>
        eb.selectFrom('fundraising.letter_gift').select('letter_id').where('gift_id', 'in', wanted),
      )
      .orderBy('id')
      .forUpdate()
      .execute();
    const thanked = await db
      .selectFrom('fundraising.letter_gift as t')
      .innerJoin(thankingLetters(db).as('l'), 'l.id', 't.letter_id')
      .innerJoin('fundraising.gift as g', 'g.id', 't.gift_id')
      .select('t.id')
      .where('t.gift_id', 'in', wanted)
      .where(stillThanks)
      .limit(1)
      .executeTakeFirst();
    if (thanked !== undefined) throw deps.refuse(409, fundraisingRefusals.thanked);
    if (body.way === 'email') {
      const people = await deps.people(
        tx,
        body.letters.map(({ donorId }) => donorId),
      );
      const known = body.letters.every(({ donorId, personId }) =>
        people.get(donorId)?.some(({ id, canEmail }) => id === personId && canEmail),
      );
      if (!known) throw deps.refuse(409, fundraisingRefusals.noEmail);
    }
    const status = { email: 'waiting', print: 'printed', noted: 'noted' }[body.way];
    const today = await deps.today(tx);
    for (const letter of body.letters) {
      const { id } = await db
        .insertInto('fundraising.letter')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          donor_party_id: letter.donorId,
          way: body.way,
          template_key: body.way === 'noted' ? null : body.templateKey,
          person_id: body.way === 'email' ? letter.personId : null,
          subject: body.way === 'noted' ? null : letter.subject,
          body: body.way === 'noted' ? null : letter.body,
          status,
          sent_on: today,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('fundraising.letter_gift')
        .values((eb) =>
          letter.giftIds.map((giftId) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            letter_id: id,
            gift_id: giftId,
          })),
        )
        .execute();
      await context.audit.record({
        action: 'fundraising.letter.written',
        entityId: id,
        changes: {
          'fundraising.letter.way': { after: body.way },
          'fundraising.letter_gift.gift_id': { after: letter.giftIds },
        },
      });
      if (body.way === 'email') await deps.queueLetter(tx, context, id);
    }
    return { letters: body.letters.length, gifts: wanted.length };
  }

  async function listLetters({ tx, input }: Args<{ query: LetterFilter }>): Promise<LetterList> {
    const { show, donor, page } = input.query;
    const narrowed = () => {
      let query = letters(tx);
      if (donor !== undefined) query = query.where('donor_party_id', '=', donor);
      if (show === 'failed') query = query.where('id', 'in', notSent(tx));
      if (show === 'receipts') query = query.where('receipt_for', 'is not', null);
      return query;
    };
    const { count } = await narrowed()
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .executeTakeFirstOrThrow();
    const total = Number(count);
    const shown = shownPage(total, page, THANKS_PAGE_SIZE);
    const rows = await narrowed()
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(THANKS_PAGE_SIZE)
      .offset((shown - 1) * THANKS_PAGE_SIZE)
      .execute();
    return {
      letters: await describeLetters(deps, tx, rows),
      total,
      page: shown,
      pageSize: THANKS_PAGE_SIZE,
    };
  }

  async function getLetter({ tx, input }: Args<LetterParams>): Promise<Letter> {
    const { letterId } = input.params;
    const row = await letters(tx).where('id', '=', letterId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const [described] = await describeLetters(deps, tx, [row]);
    if (described === undefined) throw deps.notFound();
    const db = fundraisingDb(tx);
    const words = await db
      .selectFrom('fundraising.letter')
      .select(['body', 'person_id'])
      .where('id', '=', letterId)
      .executeTakeFirstOrThrow();
    const gifts = await db
      .selectFrom('fundraising.letter_gift as t')
      .innerJoin('fundraising.gift as g', 'g.id', 't.gift_id')
      .select((eb) => [
        'g.id',
        eb.cast<string>('g.received_on', 'text').as('received_on'),
        'g.amount_minor',
        'g.currency',
      ])
      .where('t.letter_id', '=', letterId)
      .orderBy('g.received_on')
      .orderBy('g.id')
      .execute();
    const person =
      words.person_id === null
        ? undefined
        : (await deps.supporters(tx, [words.person_id])).get(words.person_id);
    return {
      ...described,
      body: words.body,
      person: person?.name ?? null,
      thankedFor: gifts.map((gift) => ({
        id: gift.id,
        receivedOn: gift.received_on,
        amountMinor: Number(gift.amount_minor),
        currency: currencyOf(gift.currency),
      })),
      createdAt: iso(row.created_at),
    };
  }

  return { listThanks, thankDonors, listLetters, getLetter };
}

/** What came of sending one email, as the platform's checked sender tells it. */
export type SendOutcome =
  | { readonly sent: true }
  | { readonly sent: false; readonly skipped: boolean; readonly code: string };

export interface LetterJobDependencies {
  readonly send: (
    tx: Tx,
    email: { personId: string; subject: string; text: string; requestId?: string },
  ) => Promise<SendOutcome>;
  /** Records the event with the job as its actor. */
  readonly audit: (event: {
    readonly action: 'fundraising.letter.sent' | 'fundraising.letter.not_sent';
    readonly entityId: string;
    readonly changes: Record<string, { before?: unknown; after?: unknown }>;
  }) => Promise<void>;
}

/** Whether a later letter that went, or is still to go, thanks for a gift this one was for. */
async function replaced(tx: Tx, letterId: string, writtenAt: Date): Promise<boolean> {
  const later = await fundraisingDb(tx)
    .selectFrom('fundraising.letter_gift as own')
    .innerJoin('fundraising.letter_gift as other', 'other.gift_id', 'own.gift_id')
    .innerJoin('fundraising.letter as l', 'l.id', 'other.letter_id')
    .select('l.id')
    .where('own.letter_id', '=', letterId)
    .where('l.id', '<>', letterId)
    .where('l.created_at', '>', writtenAt)
    .where('l.status', 'not in', NOT_SENT)
    .where('l.thanks', '=', true)
    .limit(1)
    .executeTakeFirst();
  return later !== undefined;
}

/**
 * Sends one waiting thank-you. One already sent, or refused, is left alone,
 * and one so late that somebody has written again since is not sent.
 */
export async function sendLetter(
  tx: Tx,
  deps: LetterJobDependencies,
  letterId: string,
  requestId: string,
): Promise<'missing' | 'done'> {
  const db = fundraisingDb(tx);
  const row = await db
    .selectFrom('fundraising.letter')
    .select(['person_id', 'subject', 'body', 'status', 'receipt_for', 'created_at'])
    .where('id', '=', letterId)
    .forUpdate()
    .executeTakeFirst();
  if (row === undefined) return 'missing';
  const { person_id: personId, subject, body } = row;
  if (row.status !== 'waiting') return 'done';
  // An erased person's letter lost its words, and is not sent.
  const outcome: SendOutcome =
    personId === null || subject === null || body === null
      ? { sent: false, skipped: true, code: 'no_contact_point' }
      : // A receipt is still a receipt once somebody has written to say thank you.
        row.receipt_for === null && (await replaced(tx, letterId, row.created_at))
        ? { sent: false, skipped: false, code: 'replaced' }
        : await deps.send(tx, { personId, subject, text: body, requestId });
  const status = outcome.sent ? 'sent' : outcome.skipped ? 'skipped' : 'failed';
  await db
    .updateTable('fundraising.letter')
    .set({ status, outcome_code: outcome.sent ? null : outcome.code })
    .where('id', '=', letterId)
    .execute();
  await deps.audit({
    action: outcome.sent ? 'fundraising.letter.sent' : 'fundraising.letter.not_sent',
    entityId: letterId,
    changes: { 'fundraising.letter.status': { before: 'waiting', after: status } },
  });
  return 'done';
}
