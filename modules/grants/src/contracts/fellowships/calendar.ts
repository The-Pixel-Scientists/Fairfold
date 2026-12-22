// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The sums behind a fellowship (#119): where it stands on a day, how long a
// pause was, when its reviews fall and how its stipend divides into
// instalments. Dates are `YYYY-MM-DD`, compared as text; no clock is read
// here, so the server and the screens answer alike.

/** Where a fellowship stands. Worked out from its dates and changes, never set by hand. */
export const fellowshipStandings = {
  upcoming: 'Not started',
  active: 'Under way',
  paused: 'Paused',
  finished: 'Finished',
  ended_early: 'Ended early',
} as const;

export type FellowshipStanding = keyof typeof fellowshipStandings;

export type FellowshipChangeKind = 'extension' | 'pause' | 'return' | 'early_end';

const DAY = 86_400_000;

const parse = (day: string) => Date.parse(`${day}T00:00:00Z`);
const format = (time: number) => new Date(time).toISOString().slice(0, 10);

export const addDays = (day: string, days: number): string => format(parse(day) + days * DAY);

/** Whole days from one date to another; negative when `to` is earlier. */
export const daysFrom = (from: string, to: string): number =>
  Math.round((parse(to) - parse(from)) / DAY);

/** The same day `months` later, or the last day of that month where it is shorter. */
export function addMonths(day: string, months: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return format(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(date, last)));
}

interface Dates {
  readonly startsOn: string;
  readonly endsOn: string;
}

interface Change {
  readonly kind: FellowshipChangeKind;
  readonly effectiveOn: string;
}

/** The pause that has started by `today` with no return by then; undefined while the fellow is working. */
export function openPause<C extends Change>(changes: readonly C[], today: string): C | undefined {
  // Oldest first: the last pause or return that has taken effect decides.
  const last = changes
    .filter(
      ({ kind, effectiveOn }) => (kind === 'pause' || kind === 'return') && effectiveOn <= today,
    )
    .at(-1);
  return last?.kind === 'pause' ? last : undefined;
}

/** The last pause with no return recorded after it, whether or not it has begun. */
export function pauseToReturnFrom<C extends Change>(changes: readonly C[]): C | undefined {
  const last = changes.filter(({ kind }) => kind === 'pause' || kind === 'return').at(-1);
  return last?.kind === 'pause' ? last : undefined;
}

/** Where a fellowship stands on `today`, from its dates and its changes, oldest first. */
export function fellowshipStanding(
  { startsOn, endsOn }: Dates,
  changes: readonly Change[],
  today: string,
): FellowshipStanding {
  const last = changes.at(-1);
  if (today < startsOn && last?.kind !== 'early_end') return 'upcoming';
  if (today > endsOn || (last?.kind === 'early_end' && today >= endsOn)) {
    return last?.kind === 'early_end' ? 'ended_early' : 'finished';
  }
  return openPause(changes, today) === undefined ? 'active' : 'paused';
}

/** How often a stipend is paid, in months. */
export const stipendEvery = {
  1: 'Every month',
  3: 'Every 3 months',
  4: 'Every 4 months, as terms fall',
  6: 'Every 6 months',
  12: 'Every year',
} as const;

export type StipendEvery = keyof typeof stipendEvery;

export interface Instalment {
  readonly dueOn: string;
  readonly amountMinor: number;
}

/**
 * A total divided into equal instalments, one every `everyMonths` from
 * `firstOn` to the day before the fellowship ends. What does not divide
 * evenly goes on the last one, so they always add up to the total. None
 * where the total is less than a penny each.
 */
export function stipendInstalments(
  totalMinor: number,
  firstOn: string,
  endsOn: string,
  everyMonths: number,
): Instalment[] {
  const dates: string[] = [];
  for (let index = 0; ; index++) {
    const dueOn = addMonths(firstOn, index * everyMonths);
    if (index > 0 && dueOn >= endsOn) break;
    dates.push(dueOn);
    if (dates.length > 600) break;
  }
  const each = Math.floor(totalMinor / dates.length);
  if (each < 1) return [];
  return dates.map((dueOn, index) => ({
    dueOn,
    amountMinor: index === dates.length - 1 ? totalMinor - each * (dates.length - 1) : each,
  }));
}

/** The days progress reviews fall on: every `everyMonths` after the start, and one on the last day. */
export function reviewDates({ startsOn, endsOn }: Dates, everyMonths: number): string[] {
  const dates: string[] = [];
  for (let index = 1; index <= 120; index++) {
    const dueOn = addMonths(startsOn, index * everyMonths);
    // Within a month of the end, the last review does for both.
    if (addMonths(dueOn, 1) > endsOn) break;
    dates.push(dueOn);
  }
  return [...dates, endsOn];
}
