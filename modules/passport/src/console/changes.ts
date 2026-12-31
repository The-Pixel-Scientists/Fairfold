// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What an organisation says differently from the copy it sent before. Only
// what both copies were given is compared, so a part left out of one of them
// is never read as a change to what it says.

import { formatNumber } from '@pixel-scientists/domain/platform';

import type {
  EarlierCopy,
  ProfileSection,
  ReceivedProfile,
  SharedContent,
  SharedPerson,
} from '../contracts/index.ts';
import { SHARED_YEARS } from '../contracts/index.ts';
import { accountsWords, addressLines, formatDay, money, sectionWords } from './words.ts';

export interface Change {
  readonly what: string;
  readonly before: string;
  readonly now: string;
  /** Said beside a date that moved while the file stayed as it was. */
  readonly sameFile?: true;
}

type Year = NonNullable<SharedContent['figures']>[number];
type Line = readonly [what: string, value: string | null];

const day = (value: string | null) => (value === null ? null : formatDay(value));
const whole = (value: number | null) => (value === null ? null : formatNumber(value));

/** The same lines of both copies, paired by what they are about. `missing` is said for a line one lacks. */
function compared(before: readonly Line[], now: readonly Line[], missing = 'Not given'): Change[] {
  const then = new Map(before);
  const today = new Map(now);
  return [...new Set([...today.keys(), ...then.keys()])]
    .map((what) => ({ what, before: then.get(what) ?? missing, now: today.get(what) ?? missing }))
    .filter((change) => change.before !== change.now);
}

const detailLines = ({ name, details }: SharedContent): Line[] => [
  ['Name', name],
  ...(details === null
    ? []
    : ([
        ['Also known as', details.otherName],
        ['Kind of organisation', details.legalForm],
        ['Charity number', details.charityNumber],
        ['Company number', details.companyNumber],
        ['Founded', day(details.foundedOn)],
        ['What it is for', details.purpose],
        ['What it does', details.activities],
        ['Who it helps', details.beneficiaries],
        ['Where it works', details.worksIn],
      ] satisfies Line[])),
];

const contactLines = (contact: NonNullable<SharedContent['contact']>): Line[] => [
  ['Email', contact.email],
  ['Phone', contact.phone],
  ['Website', contact.website],
  ['Address', addressLines(contact).join(', ') || null],
];

const yearLines = (year: Year): Line[] => {
  const of = `Year to ${formatDay(year.endedOn)}`;
  return [
    [`${of}: income`, money(year.incomeMinor, year.currency)],
    [`${of}: spending`, money(year.spendingMinor, year.currency)],
    [
      `${of}: free reserves`,
      year.reservesMinor === null ? null : money(year.reservesMinor, year.currency),
    ],
    [`${of}: employees`, whole(year.employees)],
    [`${of}: volunteers`, whole(year.volunteers)],
    [`${of}: accounts`, accountsWords[year.accountsChecked]],
  ];
};

function yearChanges(before: readonly Year[], now: readonly Year[]): Change[] {
  const oldest = now.at(-1)?.endedOn ?? '';
  const listed = (years: readonly Year[], endedOn: string) =>
    years.find((year) => year.endedOn === endedOn);
  return [...new Set([...now, ...before].map(({ endedOn }) => endedOn))].flatMap((endedOn) => {
    const [then, today] = [listed(before, endedOn), listed(now, endedOn)];
    if (then !== undefined && today !== undefined) {
      return compared(yearLines(then), yearLines(today));
    }
    // A copy holds the newest years only, so an old one makes way for a new one.
    if (today === undefined && now.length >= SHARED_YEARS && endedOn < oldest) return [];
    const says = (year: Year | undefined) =>
      year === undefined ? 'Not listed' : `Income ${money(year.incomeMinor, year.currency)}`;
    return [{ what: `Year to ${formatDay(endedOn)}`, before: says(then), now: says(today) }];
  });
}

const seat = (person: SharedPerson): string =>
  [
    person.role,
    ...(person.isTrustee ? ['trustee'] : []),
    ...(person.isMainContact ? ['main contact'] : []),
    ...(person.isSignatory ? ['can sign agreements'] : []),
  ].join(', ');

/** Everybody by name, two of one name together. A name erased since cannot be compared. */
function peopleLines(people: readonly SharedPerson[]): Line[] {
  const seats = new Map<string, string[]>();
  for (const person of people) {
    if (person.name === null) continue;
    seats.set(person.name, [...(seats.get(person.name) ?? []), seat(person)]);
  }
  return [...seats].map(([name, held]) => [name, held.sort().join('; ')]);
}

const bankLines = (bank: NonNullable<SharedContent['bank']>): Line[] =>
  bank.map(({ accountName, bankName, lastFour }) => {
    const account = `${accountName}, ending ${lastFour}`;
    return [`${bankName}: ${account}`, 'Listed'];
  });

const extraLines = (extra: NonNullable<SharedContent['extraDetails']>): Line[] =>
  extra.map(({ label, answer }) => [label, answer]);

function documentChanges(received: ReceivedProfile, earlier: EarlierCopy): Change[] {
  const sent = ({ title, notHeld }: { title: string | null; notHeld: boolean }) =>
    title ?? (notHeld ? 'They do not have one' : 'Nothing');
  return received.documents.flatMap((now) => {
    const then = earlier.documents.find(({ id }) => id === now.id);
    if (then === undefined) return [];
    const of = now.asked.name;
    const same = now.title !== null && then.title !== null;
    const moved = same
      ? compared(
          [
            [`${of}: approved`, day(then.approvedOn)],
            [`${of}: good until`, day(then.expiresOn)],
          ],
          [
            [`${of}: approved`, day(now.approvedOn)],
            [`${of}: good until`, day(now.expiresOn)],
          ],
        )
      : [];
    return [
      ...compared([[of, sent(then)]], [[of, sent(now)]]),
      ...moved.map((change) => (then.sameFile ? { ...change, sameFile: true as const } : change)),
    ];
  });
}

/** Everything that differs from the copy before, in the order the page shows it. */
export function changesSince(received: ReceivedProfile, earlier: EarlierCopy): Change[] {
  const [now, then] = [received.content, earlier.content];
  const both = (section: ProfileSection) =>
    received.sections.includes(section) && earlier.sections.includes(section);
  const leftOut = earlier.sections.filter(
    (section) => received.asked.includes(section) && !received.sections.includes(section),
  );
  return [
    ...compared(
      detailLines(both('details') ? then : { ...then, details: null }),
      detailLines(both('details') ? now : { ...now, details: null }),
    ),
    ...(now.contact !== null && then.contact !== null
      ? compared(contactLines(then.contact), contactLines(now.contact))
      : []),
    ...(both('people')
      ? compared(peopleLines(earlier.people), peopleLines(received.people), 'Not listed')
      : []),
    ...(now.figures !== null && then.figures !== null
      ? yearChanges(then.figures, now.figures)
      : []),
    ...(now.bank !== null && then.bank !== null
      ? compared(bankLines(then.bank), bankLines(now.bank), 'Not listed')
      : []),
    ...(now.extraDetails !== null && then.extraDetails !== null
      ? compared(extraLines(then.extraDetails), extraLines(now.extraDetails))
      : []),
    ...documentChanges(received, earlier),
    ...leftOut.map((section) => ({ what: sectionWords[section], before: 'Sent', now: 'Left out' })),
  ];
}
