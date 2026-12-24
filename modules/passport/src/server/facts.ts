// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The profile as short facts, each with a label, for a tool that helps
// somebody write about the organisation (ADR 0087). People, bank evidence and
// documents are left out: a bid rarely needs them, and they are for sharing
// with a funder that asks.

import { formatMoney, isCurrency } from '@pixel-scientists/domain/platform';

import { minor, passportDb, type Tx } from './context.ts';

export interface ProfileFact {
  readonly label: string;
  readonly text: string;
}

const money = (amountMinor: string, currency: string): string =>
  isCurrency(currency) ? formatMoney({ amountMinor: minor(amountMinor), currency }) : '';

/** What the profile says of the organisation, or null where there is none yet. */
export async function profileFacts(tx: Tx): Promise<ProfileFact[] | null> {
  const db = passportDb(tx);
  const profile = await db
    .selectFrom('passport.profile')
    .select((eb) => [
      'name',
      'legal_form',
      'charity_number',
      'company_number',
      eb.cast<string | null>('founded_on', 'text').as('founded_on'),
      'purpose',
      'activities',
      'beneficiaries',
      'works_in',
      'website',
    ])
    .executeTakeFirst();
  if (profile === undefined) return null;
  const extra = await db
    .selectFrom('passport.extra_detail')
    .select(['label', 'answer'])
    .where('answer', 'is not', null)
    .orderBy('position')
    .orderBy('label')
    .execute();
  const year = await db
    .selectFrom('passport.profile_year')
    .select((eb) => [
      eb.cast<string>('ended_on', 'text').as('ended_on'),
      'currency',
      'income_minor',
      'spending_minor',
      'reserves_minor',
      'employees',
      'volunteers',
    ])
    .orderBy('ended_on', 'desc')
    .limit(1)
    .executeTakeFirst();
  const facts: [string, string | null][] = [
    ['Name', profile.name],
    ['Legal form', profile.legal_form],
    ['Charity number', profile.charity_number],
    ['Company number', profile.company_number],
    ['Founded', profile.founded_on?.slice(0, 4) ?? null],
    ['Purpose', profile.purpose],
    ['What we do', profile.activities],
    ['Who we help', profile.beneficiaries],
    ['Where we work', profile.works_in],
    ['Website', profile.website],
    ...extra.map(({ label, answer }): [string, string | null] => [label, answer]),
  ];
  if (year !== undefined) {
    const ended = `year to ${year.ended_on.slice(0, 7)}`;
    facts.push(
      [`Income, ${ended}`, money(year.income_minor, year.currency)],
      [`Spending, ${ended}`, money(year.spending_minor, year.currency)],
      [
        `Reserves, ${ended}`,
        year.reserves_minor === null ? null : money(year.reserves_minor, year.currency),
      ],
      [`Employees, ${ended}`, year.employees === null ? null : String(year.employees)],
      [`Volunteers, ${ended}`, year.volunteers === null ? null : String(year.volunteers)],
    );
  }
  return facts.flatMap(([label, text]) => (text === null || text === '' ? [] : [{ label, text }]));
}
