// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the relationships pages say about their figures, and the address of
// the list behind each one.

import { count, counted, percent } from '@pixel-scientists/ui/tool';

import { spokenBands, spokenKeys, standings } from '../../contracts/index.ts';
import type { Reach, ReachQuery, SpokenBand } from '../../contracts/index.ts';
import { REACHED_PATH } from '../paths.ts';

/** The list of the organisations a figure counts. */
export function organisationsBehind(query: ReachQuery): string {
  const search = new URLSearchParams(
    Object.entries<string | undefined>(query).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, value]],
    ),
  ).toString();
  return search === '' ? REACHED_PATH : `${REACHED_PATH}?${search}`;
}

/** A share, never rounded to none or to all of them where it is neither. */
export function share(part: number, whole: number): string {
  const rounded = percent(part, whole, '0%');
  if (part > 0 && rounded === '0%') return 'Under 1%';
  return part < whole && rounded === '100%' ? 'Over 99%' : rounded;
}

const RECENT: readonly SpokenBand[] = ['three', 'six', 'year'];

/** How many organisations were spoken to in the last 12 months. */
export const spokenLately = ({ spoken }: Reach['groups'][number]): number =>
  RECENT.reduce((sum, band) => sum + spoken[band], 0);

export const total = (groups: Reach['groups'], of: (group: Reach['groups'][number]) => number) =>
  groups.reduce((sum, group) => sum + of(group), 0);

const organisations = (n: number) => counted(n, 'organisation', 'organisations');

/** The one thing to notice about who has been spoken to. */
export function spokenTakeaway({ groups }: Reach): string {
  const live = groups.find(({ standing }) => standing === 'live');
  const about = live !== undefined && live.organisations > 0 ? live : undefined;
  const all = about?.organisations ?? total(groups, (group) => group.organisations);
  const lately = about === undefined ? total(groups, spokenLately) : spokenLately(about);
  const who = `${organisations(all)}${about === undefined ? '' : ` ${standings.live.of}`}`;
  return lately === all
    ? `Somebody has spoken to all ${who} in the last 12 months.`
    : `Of ${who}, ${count(all - lately)} had no call, meeting or email recorded in the last 12 months.`;
}

export function monthsTakeaway(months: Reach['months']): string {
  const sum = (kind: 'call' | 'meeting' | 'email') =>
    months.reduce((all, month) => all + month[kind], 0);
  const all = sum('call') + sum('meeting') + sum('email');
  if (all === 0) return 'No call, meeting or email was recorded in the last 12 months.';
  return `${counted(sum('call'), 'call', 'calls')}, ${counted(sum('meeting'), 'meeting', 'meetings')} and ${counted(sum('email'), 'email', 'emails')} were recorded in the last 12 months.`;
}

export function linksTakeaway({ linked, links }: Reach): string {
  if (links.length === 0) return 'No link to an organisation is recorded yet.';
  return linked === 0
    ? 'No organisation is linked to another yet.'
    : `${organisations(linked)} ${linked === 1 ? 'is' : 'are'} linked to another.`;
}

/** What a list shows, in a sentence. */
export function listSays({ standing, spoken, linked }: ReachQuery, found: number): string {
  const said = {
    recent: 'spoken to in the last 12 months',
    quiet: 'with no contact recorded in the last 12 months',
    three: 'last spoken to in the last 3 months',
    six: 'last spoken to 3 to 6 months ago',
    year: 'last spoken to 6 to 12 months ago',
    older: 'last spoken to over a year ago',
    never: 'with no contact recorded',
  } as const;
  return [
    organisations(found),
    standing === undefined
      ? undefined
      : standing === 'unfunded'
        ? 'never awarded a grant'
        : standings[standing].of,
    spoken === undefined ? undefined : said[spoken],
    linked === undefined
      ? undefined
      : linked === 'any'
        ? 'linked to another organisation'
        : 'never awarded a grant and linked to one that was',
  ]
    .filter((part) => part !== undefined)
    .join(', ');
}

export const standingOptions = [
  { value: '', label: 'Any' },
  ...Object.entries(standings).map(([value, { label }]) => ({ value, label })),
  { value: 'unfunded', label: 'Never awarded a grant' },
];

export const spokenOptions = [
  { value: '', label: 'Any time or never' },
  { value: 'recent', label: 'In the last 12 months' },
  { value: 'quiet', label: 'Not in the last 12 months' },
  ...spokenKeys.map((value) => ({ value, label: spokenBands[value].label })),
];

export const linkedOptions = [
  { value: '', label: 'Linked or not' },
  { value: 'any', label: 'Linked to another organisation' },
  { value: 'funded', label: 'Never awarded, linked to one that was' },
];
