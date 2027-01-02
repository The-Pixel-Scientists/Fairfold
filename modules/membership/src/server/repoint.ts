// SPDX-License-Identifier: AGPL-3.0-or-later
//
// membership's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not the tool is switched on. A member row that
// names the loser now names the survivor. Where both have one, what is under
// the loser's moves to the survivor's, which takes the better standing of the
// two, and the empty row goes.
//
// Where the survivor already has what another would give them (a term over
// the same days, a plan for the same year), the other stays where it is: both
// were recorded, and choosing between them is not the merge's to do. The row
// it stays under is then history only: it has left, and counts for nobody.
// What nobody should be asked or answer twice is settled: a second open
// application is withdrawn, a second unpaid amount for the same term is
// cancelled, and a second place at an event to come is given back. The merge's own record names both.

import { funderToday, moveRows } from '@pixel-scientists/db';
import {
  givesBack,
  type RepointInput,
  type RepointParty,
  type RepointResult,
  type RepointRow,
} from '@pixel-scientists/party/contracts';
import { addDays } from '@pixel-scientists/domain/platform';

import { paidTowards } from './billing.ts';
import { membershipDb, type MembershipDependencies, type Tx } from './context.ts';
import type { MemberRow } from './rows.ts';

const repointed = (table: string, ids: readonly { id: string }[]): RepointRow[] =>
  ids.map(({ id }) => ({ table, rowId: id, change: 'repointed' }));

/** What the merge settled because nobody should be asked or answer twice. */
const ended = (table: string, ids: readonly { id: string }[]): RepointRow[] =>
  ids.map(({ id }) => ({ table, rowId: id, change: 'link_ended' }));

/**
 * One line for each row, the first, as the merge keeps them. A booking or a
 * notice names a person and a member and moves for both, and what was settled
 * then moves with its member.
 */
function eachOnce(rows: readonly RepointRow[]): RepointRow[] {
  const seen = new Set<string>();
  return rows.filter(({ table, rowId }) => {
    const key = `${table}:${rowId}`;
    return !seen.has(key) && seen.add(key);
  });
}

type Dependencies = Pick<MembershipDependencies, 'events'>;

type MemberFacts = Pick<
  MemberRow,
  | 'id'
  | 'person_id'
  | 'organisation_id'
  | 'number'
  | 'status'
  | 'grade_id'
  | 'joined_on'
  | 'returned_on'
  | 'ended_on'
  | 'leaving_reason_id'
  | 'note'
>;

/** Rows that name a person beside the member they are about. */
async function movePeople(tx: Tx, loserId: string, survivorId: string): Promise<RepointRow[]> {
  const db = membershipDb(tx);
  // Someone who looked after one membership under both records looks after it once.
  const dropped = await db
    .deleteFrom('membership.contact')
    .where('person_id', '=', loserId)
    .where('member_id', 'in', (eb) =>
      eb
        .selectFrom('membership.contact as kept')
        .select('kept.member_id')
        .where('kept.person_id', '=', survivorId),
    )
    .returning('id')
    .execute();
  const contacts = await db
    .updateTable('membership.contact')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const bookings = await db
    .updateTable('membership.booking')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where('event_id', 'not in', (eb) =>
      eb
        .selectFrom('membership.booking as kept')
        .select('kept.event_id')
        .where('kept.person_id', '=', survivorId),
    )
    .returning('id')
    .execute();
  const notices = await db
    .updateTable('membership.notice')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('membership.notice as kept')
            .select('kept.id')
            .whereRef('kept.term_id', '=', 'membership.notice.term_id')
            .whereRef('kept.step', '=', 'membership.notice.step')
            .where('kept.person_id', '=', survivorId),
        ),
      ),
    )
    .returning('id')
    .execute();
  return [
    ...ended('membership.contact', dropped),
    ...repointed('membership.contact', contacts),
    ...repointed('membership.booking', bookings),
    ...repointed('membership.notice', notices),
  ];
}

/**
 * Cancels what one row was asked for a term that has not started, where
 * nothing has been paid towards it and the other row was asked for the same.
 * With `settled`, only where the other's has been paid towards or has started.
 */
async function cancelTwice(
  tx: Tx,
  on: string,
  other: string,
  today: string,
  settled: boolean,
): Promise<{ id: string }[]> {
  return membershipDb(tx)
    .updateTable('membership.charge')
    .set({ status: 'cancelled', settled_on: today })
    .where('member_id', '=', on)
    .where('kind', '=', 'subscription')
    .where('status', '=', 'open')
    .where('term_id', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('membership.payment as p')
            .select('p.id')
            .whereRef('p.charge_id', '=', 'membership.charge.id'),
        ),
      ),
    )
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('membership.charge as same')
          .select('same.id')
          .where('same.member_id', '=', other)
          .where('same.kind', '=', 'subscription')
          .where('same.status', 'in', ['open', 'paid'])
          .whereRef('same.covers_from', '=', 'membership.charge.covers_from')
          .$if(settled, (same) =>
            same.where((own) =>
              own.or([
                own('same.status', '=', 'paid'),
                own('same.term_id', 'is not', null),
                own.exists(
                  own
                    .selectFrom('membership.payment as p')
                    .select('p.id')
                    .whereRef('p.charge_id', '=', 'same.id'),
                ),
              ]),
            ),
          ),
      ),
    )
    .returning('id')
    .execute();
}

/**
 * One place at each event to come for somebody booked there under both
 * records. The row that names the survivor stays, with whichever place is
 * held and whichever amount has more paid towards it. The other place goes,
 * and what was asked for it unless some of that was paid, which staff refund.
 */
async function keepOnePlace(
  deps: Dependencies,
  tx: Tx,
  gone: MemberFacts,
  kept: MemberFacts,
  today: string,
): Promise<RepointRow[]> {
  const db = membershipDb(tx);
  if (gone.person_id === null || kept.person_id === null) return [];
  const bookings = await db
    .selectFrom('membership.booking as b')
    .innerJoin('membership.event as e', 'e.id', 'b.event_id')
    .select([
      'b.id',
      'b.person_id',
      'b.status',
      'b.source',
      'b.attendee_id',
      'b.charge_id',
      'e.event_id',
    ])
    .where('b.person_id', 'in', [gone.person_id, kept.person_id])
    .where('b.member_id', 'in', [gone.id, kept.id])
    .forUpdate('b')
    .execute();
  const coming = new Set(
    (
      await deps.events.read(
        tx,
        bookings.map((booking) => booking.event_id),
      )
    )
      .filter((event) => !event.cancelled && (event.endsOn ?? event.startsOn) >= today)
      .map(({ id }) => id),
  );
  const settled: RepointRow[] = [];
  for (const theirs of bookings) {
    if (theirs.person_id !== gone.person_id || theirs.status !== 'booked') continue;
    const ours = bookings.find(
      (row) => row.person_id === kept.person_id && row.event_id === theirs.event_id,
    );
    if (ours === undefined || !coming.has(theirs.event_id)) continue;
    const held = ours.status === 'booked';
    const charges = [ours.charge_id, theirs.charge_id];
    const paid = await paidTowards(
      tx,
      charges.filter((id) => id !== null),
    );
    const [oursPaid = 0, theirsPaid = 0] = charges.map((id) => paid.get(id ?? '') ?? 0);
    const takesCharge = !held || theirsPaid > oursPaid;
    await db
      .updateTable('membership.booking')
      .set({
        status: 'booked',
        ...(held ? {} : { source: theirs.source, attendee_id: theirs.attendee_id }),
        ...(takesCharge ? { charge_id: theirs.charge_id } : {}),
      })
      .where('id', '=', ours.id)
      .execute();
    await db
      .updateTable('membership.booking')
      .set({
        status: 'cancelled',
        ...(held ? {} : { attendee_id: null }),
        ...(takesCharge ? { charge_id: ours.charge_id } : {}),
      })
      .where('id', '=', theirs.id)
      .execute();
    settled.push(...ended('membership.booking', [theirs]));
    if (!held) continue;
    if (theirs.attendee_id !== null) await deps.events.remove(tx, theirs.attendee_id);
    const spare = takesCharge ? ours.charge_id : theirs.charge_id;
    if (spare === null || (paid.get(spare) ?? 0) > 0) continue;
    const dropped = await db
      .updateTable('membership.charge')
      .set({ status: 'cancelled', settled_on: today })
      .where('id', '=', spare)
      .where('status', '=', 'open')
      .returning('id')
      .execute();
    settled.push(...ended('membership.charge', dropped));
  }
  return settled;
}

/** Moves everything it can from one member row to another. */
async function moveRecords(
  deps: Dependencies,
  tx: Tx,
  gone: MemberFacts,
  kept: MemberFacts,
  today: string,
): Promise<RepointRow[]> {
  const db = membershipDb(tx);
  const [from, to] = [gone.id, kept.id];
  const moved: RepointRow[] = [];
  const set = { member_id: to };

  // One application is open at a time. A member's own request comes before one to join.
  const open = await db
    .selectFrom('membership.application')
    .select(['id', 'member_id'])
    .where('member_id', 'in', [from, to])
    .where('status', 'in', ['waiting', 'asked'])
    .execute();
  const second = kept.joined_on === null && gone.joined_on !== null ? to : from;
  const withdrawn =
    open.length > 1
      ? await db
          .updateTable('membership.application')
          .set({ status: 'withdrawn', decided_at: new Date() })
          .where('member_id', '=', second)
          .where('status', 'in', ['waiting', 'asked'])
          .returning('id')
          .execute()
      : [];
  const applications = await db
    .updateTable('membership.application')
    .set(set)
    .where('member_id', '=', from)
    .returning('id')
    .execute();
  moved.push(...repointed('membership.application', applications));

  const spans = await db
    .selectFrom('membership.term')
    .select((eb) => [
      'id',
      'member_id',
      eb.cast<string>('starts_on', 'text').as('from'),
      eb.cast<string | null>('ends_on', 'text').as('until'),
    ])
    .where('member_id', 'in', [from, to])
    .execute();
  const held = spans.filter((span) => span.member_id === to);
  const overlaps = (span: (typeof spans)[number]) =>
    held.some(
      (other) =>
        (other.until === null || span.from <= other.until) &&
        (span.until === null || other.from <= span.until),
    );
  const theirs = spans.filter((span) => span.member_id === from);
  const clear = theirs.filter((span) => !overlaps(span));
  const movedTerms = clear.map((span) => span.id);
  if (movedTerms.length > 0) {
    await db.updateTable('membership.term').set(set).where('id', 'in', movedTerms).execute();
  }
  // A term that runs on past every other moves with the days the others do not cover.
  const [last] = theirs
    .filter((span) => !clear.includes(span))
    .sort((a, b) => b.from.localeCompare(a.from));
  const ends = [...held, ...clear].map((span) => span.until);
  if (last !== undefined && !ends.includes(null)) {
    const end =
      ends
        .filter((day) => day !== null)
        .sort()
        .at(-1) ?? '';
    if (last.until === null || last.until > end) {
      await db
        .updateTable('membership.term')
        .set({ ...set, starts_on: addDays(end, 1) })
        .where('id', '=', last.id)
        .execute();
      movedTerms.push(last.id);
    }
  }
  moved.push(
    ...repointed(
      'membership.term',
      movedTerms.map((id) => ({ id })),
    ),
  );
  const cancelled = [
    ...(await cancelTwice(tx, to, from, today, true)),
    ...(await cancelTwice(tx, from, to, today, false)),
  ];
  // What was asked for a term goes with it, and nothing is asked for twice.
  const charges = await db
    .updateTable('membership.charge')
    .set(set)
    .where('member_id', '=', from)
    .where((eb) =>
      eb.and([
        eb.or([
          eb('term_id', 'is', null),
          ...(movedTerms.length === 0 ? [] : [eb('term_id', 'in', movedTerms)]),
        ]),
        eb.or([
          eb('kind', '<>', 'subscription'),
          eb('status', 'not in', ['open', 'paid']),
          eb.not(
            eb.exists(
              eb
                .selectFrom('membership.charge as same')
                .select('same.id')
                .where('same.member_id', '=', to)
                .where('same.kind', '=', 'subscription')
                .where('same.status', 'in', ['open', 'paid'])
                .whereRef('same.covers_from', '=', 'membership.charge.covers_from'),
            ),
          ),
        ]),
      ]),
    )
    .returning('id')
    .execute();
  moved.push(...repointed('membership.charge', charges));

  const plans = await db
    .updateTable('membership.plan')
    .set(set)
    .where('member_id', '=', from)
    .where('starts_on', 'not in', (eb) =>
      eb
        .selectFrom('membership.plan as same')
        .select('same.starts_on')
        .where('same.member_id', '=', to),
    )
    .returning('id')
    .execute();
  moved.push(...repointed('membership.plan', plans));
  if (plans.length > 0) {
    const goals = await db
      .updateTable('membership.goal')
      .set(set)
      .where(
        'plan_id',
        'in',
        plans.map((plan) => plan.id),
      )
      .returning('id')
      .execute();
    moved.push(...repointed('membership.goal', goals));
  }
  // A goal left behind keeps its activities with it.
  const activities = await db
    .updateTable('membership.activity')
    .set(set)
    .where('member_id', '=', from)
    .where((eb) =>
      eb.or([
        eb('goal_id', 'is', null),
        eb('goal_id', 'in', (own) =>
          own.selectFrom('membership.goal as g').select('g.id').where('g.member_id', '=', to),
        ),
      ]),
    )
    .returning('id')
    .execute();
  moved.push(...repointed('membership.activity', activities));
  if (activities.length > 0) {
    const evidence = await db
      .updateTable('membership.evidence')
      .set(set)
      .where(
        'activity_id',
        'in',
        activities.map((activity) => activity.id),
      )
      .returning('id')
      .execute();
    moved.push(...repointed('membership.evidence', evidence));
  }

  const places = await keepOnePlace(deps, tx, gone, kept, today);
  const bookings = await db
    .updateTable('membership.booking')
    .set(set)
    .where('member_id', '=', from)
    .returning('id')
    .execute();
  moved.push(...repointed('membership.booking', bookings));

  const reviews = await db
    .updateTable('membership.review_member')
    .set(set)
    .where('member_id', '=', from)
    .where('review_id', 'not in', (eb) =>
      eb
        .selectFrom('membership.review_member as same')
        .select('same.review_id')
        .where('same.member_id', '=', to),
    )
    .returning('id')
    .execute();
  moved.push(...repointed('membership.review_member', reviews));

  const notices = await db
    .updateTable('membership.notice')
    .set(set)
    .where('member_id', '=', from)
    .where((eb) =>
      eb.or([
        eb('term_id', 'is', null),
        ...(movedTerms.length === 0 ? [] : [eb('term_id', 'in', movedTerms)]),
      ]),
    )
    .returning('id')
    .execute();
  moved.push(...repointed('membership.notice', notices));

  // Those who look after either look after the one that stays.
  await db
    .deleteFrom('membership.contact')
    .where('member_id', '=', from)
    .where('person_id', 'in', (eb) =>
      eb
        .selectFrom('membership.contact as same')
        .select('same.person_id')
        .where('same.member_id', '=', to),
    )
    .execute();
  const contacts = await db
    .updateTable('membership.contact')
    .set(set)
    .where('member_id', '=', from)
    .returning('id')
    .execute();
  moved.push(...repointed('membership.contact', contacts));

  // Someone has one line in the directory: their own words on the record that stays win.
  const [line] = await db
    .selectFrom('membership.directory_entry')
    .select('id')
    .where('member_id', '=', to)
    .execute();
  if (line === undefined) {
    const entries = await db
      .updateTable('membership.directory_entry')
      .set(set)
      .where('member_id', '=', from)
      .returning('id')
      .execute();
    moved.push(...repointed('membership.directory_entry', entries));
  } else {
    await db.deleteFrom('membership.directory_entry').where('member_id', '=', from).execute();
  }
  return [
    ...ended('membership.application', withdrawn),
    ...ended('membership.charge', cancelled),
    ...places,
    ...moved,
  ];
}

/** Whether anything is still under a member row that could not move. */
async function isEmpty(tx: Tx, memberId: string): Promise<boolean> {
  const { left } = await tx
    .selectNoFrom((outer) => {
      const eb = outer;
      const tables = [
        'membership.application',
        'membership.term',
        'membership.charge',
        'membership.plan',
        'membership.goal',
        'membership.activity',
        'membership.review_member',
        'membership.notice',
      ] as const;
      return eb
        .or(
          tables.map((table) =>
            eb.exists(
              membershipDb(tx)
                .selectFrom(`${table as 'membership.term'} as stayed`)
                .select('stayed.id')
                .where('stayed.member_id', '=', memberId),
            ),
          ),
        )
        .as('left');
    })
    .executeTakeFirstOrThrow();
  return !left;
}

/**
 * The standing a merged record has: someone who is a member under either is a
 * member, and of two that have ended the later end counts.
 */
function mergedStatus(kept: MemberFacts, gone: MemberFacts) {
  const order = ['member', 'lapsed', 'left', 'applying', 'refused'] as const;
  const [ours, theirs] = [order.indexOf(kept.status), order.indexOf(gone.status)];
  const from =
    theirs < ours || (theirs === ours && (gone.ended_on ?? '') > (kept.ended_on ?? ''))
      ? gone
      : kept;
  const joined = [kept.joined_on, gone.joined_on].filter((day) => day !== null).sort()[0] ?? null;
  return {
    status: from.status,
    grade_id: from.grade_id,
    ended_on: from.ended_on,
    leaving_reason_id: from.leaving_reason_id,
    joined_on: joined,
    returned_on: from.returned_on,
    number: kept.number ?? gone.number,
    note: [kept.note, gone.note]
      .filter((note) => note !== '')
      .join('\n\n')
      .slice(0, 4000)
      .trim(),
  };
}

async function repoint(
  deps: Dependencies,
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  const db = membershipDb(tx);
  const party = kind === 'person' ? 'person_id' : 'organisation_id';
  const rows: RepointRow[] = kind === 'person' ? await movePeople(tx, loserId, survivorId) : [];
  const members: MemberFacts[] = await db
    .selectFrom('membership.member')
    .select((eb) => [
      'id',
      'person_id',
      'organisation_id',
      'number',
      'status',
      'grade_id',
      'leaving_reason_id',
      'note',
      eb.cast<string | null>('joined_on', 'text').as('joined_on'),
      eb.cast<string | null>('returned_on', 'text').as('returned_on'),
      eb.cast<string | null>('ended_on', 'text').as('ended_on'),
    ])
    .$narrowType<{ status: MemberRow['status'] }>()
    .where(party, 'in', [loserId, survivorId])
    .orderBy('id')
    .forUpdate()
    .execute();
  const loser = members.find((row) => row[party] === loserId);
  const survivor = members.find((row) => row[party] === survivorId);
  if (loser === undefined) return { ok: true, rows };
  if (survivor === undefined) {
    const moved = await db
      .updateTable('membership.member')
      .set({ [party]: survivorId })
      .where('id', '=', loser.id)
      .returning('id')
      .execute();
    return { ok: true, rows: [...rows, ...repointed('membership.member', moved)] };
  }
  const today = await funderToday(tx);
  // Two rows become one, which an unmerge cannot take apart.
  rows.push({ table: 'membership.member', rowId: loser.id, change: 'link_ended' });
  rows.push(...(await moveRecords(deps, tx, loser, survivor, today)));
  if (await isEmpty(tx, loser.id)) {
    await db.deleteFrom('membership.member').where('id', '=', loser.id).execute();
  } else {
    // What stays is history: no longer a member, nor someone who joined or left a second time.
    await db
      .updateTable('membership.member')
      .set({
        status: 'left',
        joined_on: null,
        ended_on: loser.ended_on ?? today,
        note: '',
        ...(survivor.number === null ? { number: null } : {}),
      })
      .where('id', '=', loser.id)
      .execute();
  }
  await db
    .updateTable('membership.member')
    .set(mergedStatus(survivor, loser))
    .where('id', '=', survivor.id)
    .execute();
  return { ok: true, rows: eachOnce(rows) };
}

/**
 * membership's entry in the registry the merge executor runs.
 * An unmerge gives back a membership whose whole row moved, with the places
 * and notices of its person. Where both were members, their records were
 * joined, and it refuses.
 */
export const membershipRepoint = (deps: Dependencies): RepointParty<Tx> => ({
  module: 'membership',
  repoint: (tx, input) => repoint(deps, tx, input),
  restore: givesBack(moveRows, {
    person: {
      'membership.member': 'person_id',
      'membership.contact': 'person_id',
      'membership.booking': 'person_id',
      'membership.notice': 'person_id',
    },
    organisation: { 'membership.member': 'organisation_id' },
  }),
});
