// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where each gift stands for Gift Aid, worked out by the database so a list
// of thousands can be narrowed to the ones that are ready or held up. The
// view fundraising.gift_aid says which declaration covers a gift and which
// claim it is on. What needs today's date or the shared record is added
// here.

import {
  benefitLimit,
  CLAIM_YEARS,
  financialYearOf,
  GIFT_AID_CURRENCY,
  monthsAfter,
  type AidStanding,
} from '../contracts/index.ts';
import { fundraisingDb, readTenant, type FundraisingDependencies, type Tx } from './context.ts';
import { stillThanks, thankingLetters } from './thanking.ts';

/** What a gift's standing depends on beside its own row. */
export interface AidFacts {
  /** The first day of the oldest financial year a claim can still reach. */
  readonly cutoff: string;
  readonly startMonth: number;
  /** Donors who can make no declaration: organisations, and people since erased. */
  readonly notPeople: readonly string[];
}

export async function readAidFacts(deps: FundraisingDependencies, tx: Tx): Promise<AidFacts> {
  const { startMonth } = await readTenant(tx);
  const today = await deps.today(tx);
  const donors = await fundraisingDb(tx)
    .selectFrom('fundraising.gift')
    .select('donor_party_id')
    .distinct()
    .where('donor_party_id', 'is not', null)
    .execute();
  const names = await deps.supporters(
    tx,
    donors.flatMap(({ donor_party_id: id }) => (id === null ? [] : [id])),
  );
  return {
    cutoff: financialYearOf(monthsAfter(today, -12 * CLAIM_YEARS), startMonth).startsOn,
    startMonth,
    notPeople: donors.flatMap(({ donor_party_id: id }) =>
      id === null || names.get(id)?.kind === 'person' ? [] : [id],
    ),
  };
}

/** The last day Gift Aid can be claimed on a gift. */
export const claimBy = (receivedOn: string, startMonth: number): string =>
  monthsAfter(financialYearOf(receivedOn, startMonth).endsOn, 12 * CLAIM_YEARS);

/** Every gift with its standing, in a query the caller narrows and pages. */
export function giftsStanding(tx: Tx, { cutoff, notPeople }: AidFacts) {
  const db = fundraisingDb(tx);
  const inner = db
    .selectFrom('fundraising.gift as g')
    .innerJoin('fundraising.gift_aid as a', 'a.gift_id', 'g.id')
    .selectAll('g')
    .select((eb) => [
      'a.declaration_id',
      'a.claim_id',
      'a.claim_number',
      'a.claim_status',
      'a.given_back_claim_id',
      eb.cast<string>('g.received_on', 'text').as('received_day'),
      eb
        .exists(
          eb
            .selectFrom('fundraising.letter_gift as t')
            .innerJoin(thankingLetters(db).as('l'), 'l.id', 't.letter_id')
            .select('t.id')
            .whereRef('t.gift_id', '=', 'g.id')
            .where(stillThanks),
        )
        .as('thanked'),
      eb
        .case()
        .when('g.status', '=', 'voided')
        .then<AidStanding>('none')
        .when('a.claim_status', '=', 'draft')
        .then<AidStanding>('drafted')
        .when('a.claim_status', 'is not', null)
        .then<AidStanding>('claimed')
        .when(
          eb.exists(
            eb
              .selectFrom('fundraising.small_line as s')
              .select('s.id')
              .whereRef('s.gift_id', '=', 'g.id'),
          ),
        )
        .then<AidStanding>('small')
        .when(
          eb.or([
            eb('g.donor_party_id', 'is', null),
            eb('g.currency', '<>', GIFT_AID_CURRENCY),
            eb('g.legacy_id', 'is not', null),
            ...(notPeople.length === 0 ? [] : [eb('g.donor_party_id', 'in', [...notPeople])]),
          ]),
        )
        .then<AidStanding>('none')
        .when('g.gift_aid_bar', 'is not', null)
        .then<AidStanding>('barred')
        .when(eb.cast<string>('g.received_on', 'text'), '<', cutoff)
        .then<AidStanding>('late')
        // The same sum as benefitLimit(), which a test holds this to: past
        // £100, £25 and a twentieth of the rest is £20 and a twentieth of it all.
        .when(
          'g.benefit_minor',
          '>',
          eb.fn<string>('least', [
            eb.val(benefitLimit(Number.MAX_SAFE_INTEGER)),
            eb
              .case()
              .when('g.amount_minor', '<=', '10000')
              .then(eb('g.amount_minor', '/', '4'))
              .else(eb(eb('g.amount_minor', '/', '20'), '+', '2000'))
              .end(),
          ]),
        )
        .then<AidStanding>('benefit')
        .when('a.declaration_id', 'is', null)
        .then<AidStanding>('undeclared')
        .when('a.unconfirmed', '=', true)
        .then<AidStanding>('unconfirmed')
        .else<AidStanding>('ready')
        .end()
        .as('standing'),
    ]);
  return db.selectFrom(inner.as('gift'));
}

export type StandingQuery = ReturnType<typeof giftsStanding>;
