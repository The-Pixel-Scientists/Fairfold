// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The map (ADR 0086): a tile for each nation and region of England, all the
// same size, each saying its own figure, so London is as easy to read as
// Scotland. Shading repeats what the figure says and adds nothing to it. The
// table under the map holds the same facts.

import { cx } from '@pixel-scientists/ui';

import { mapPlaceCodes, mapPlaces, PLACE_UNKNOWN, widerPlaces } from '../contracts/index.ts';
import type { FactRow, MapPlace } from '../contracts/index.ts';
import { count, money, number, shortMoney } from './words.ts';

export const measures = ['amount', 'grants', 'ownAmount', 'ownGrants'] as const;
export type Measure = (typeof measures)[number];

export const measureWords: Readonly<Record<Measure, string>> = {
  amount: "Others' money",
  grants: "Others' grants",
  ownAmount: 'Our money',
  ownGrants: 'Our grants',
};

const valueOf = (row: FactRow | undefined, measure: Measure): number =>
  row === undefined
    ? 0
    : {
        amount: row.amountMinor,
        grants: row.grants,
        ownAmount: row.ownAmountMinor,
        ownGrants: row.ownGrants,
      }[measure];

/** The top of each shade, as a share of the largest place. Money bunches, so the bands double. */
const bands = [
  { to: 0, tile: 'border border-dashed border-edge bg-surface text-ink' },
  { to: 1 / 8, tile: 'bg-info/10 text-ink' },
  { to: 1 / 4, tile: 'bg-info/25 text-ink' },
  { to: 1 / 2, tile: 'bg-info/45 text-ink' },
  { to: 1, tile: 'bg-info text-on-accent' },
] as const;

const bandOf = (value: number, max: number) =>
  bands.find(({ to }) => value <= to * max) ?? bands[4];

const at: Readonly<Record<MapPlace, string>> = {
  S92000003: 'col-start-3 row-start-1',
  N92000002: 'col-start-1 row-start-2',
  E12000001: 'col-start-4 row-start-2',
  E12000002: 'col-start-3 row-start-3',
  E12000003: 'col-start-4 row-start-3',
  W92000004: 'col-start-2 row-start-4',
  E12000005: 'col-start-3 row-start-4',
  E12000004: 'col-start-4 row-start-4',
  E12000006: 'col-start-5 row-start-4',
  E12000009: 'col-start-3 row-start-5',
  E12000008: 'col-start-5 row-start-5',
  E12000007: 'col-start-4 row-start-5',
};

export function TileMap({
  rows,
  measure,
  currency,
  chosen,
  onChoose,
}: {
  rows: readonly FactRow[];
  measure: Measure;
  currency: string;
  chosen: string | undefined;
  /** Called with a place, or null to show everywhere again. */
  onChoose: (place: string | null) => void;
}) {
  const byPlace = new Map(rows.map((row) => [row.key, row]));
  const value = (place: string) => valueOf(byPlace.get(place), measure);
  const max = Math.max(1, ...mapPlaceCodes.map(value));
  const isMoney = measure === 'amount' || measure === 'ownAmount';
  const short = (amount: number) => (isMoney ? shortMoney(amount, currency) : number(amount));
  const long = (amount: number) => (isMoney ? money(amount, currency) : count(amount, 'grant'));

  /** `letters` stand for the name where a tile is too small for words, as on a phone. */
  const button = (
    place: string,
    name: string,
    shown: string,
    look: string,
    letters: string | null = null,
  ) => (
    <button
      type="button"
      aria-pressed={chosen === place}
      title={`${name}: ${long(value(place))}`}
      onClick={() => {
        onChoose(chosen === place ? null : place);
      }}
      className={cx(
        'relative flex h-full w-full min-w-0 flex-col items-start justify-between gap-1 rounded-sm p-1.5 text-left sm:p-2',
        'hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        look,
        chosen === place && 'ring-2 ring-ink ring-offset-2 ring-offset-surface',
        chosen !== undefined && chosen !== place && 'opacity-60',
      )}
    >
      {letters !== null && (
        <span aria-hidden="true" className="m-auto text-xs font-semibold sm:hidden">
          {letters}
        </span>
      )}
      <span
        className={cx(
          'w-full text-xs leading-tight break-words',
          letters !== null && 'sr-only sm:not-sr-only',
        )}
      >
        {shown}{' '}
      </span>
      <span
        className={cx(
          'text-sm font-semibold tabular-nums sm:text-body',
          letters !== null && 'sr-only sm:not-sr-only',
        )}
      >
        {short(value(place))}
      </span>
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <ul
        role="list"
        aria-label={`${measureWords[measure]} by nation and region`}
        className="grid max-w-xl grid-cols-5 grid-rows-5 gap-0.5 sm:gap-1"
      >
        {mapPlaceCodes.map((place) => (
          <li key={place} className={cx('aspect-square min-w-0', at[place])}>
            {button(
              place,
              mapPlaces[place].name,
              mapPlaces[place].short,
              bandOf(value(place), max).tile,
              mapPlaces[place].letters,
            )}
          </li>
        ))}
      </ul>
      <div className="flex max-w-xl flex-col gap-2">
        <h3 className="text-sm font-medium text-ink">Wider than one place, or not known</h3>
        <ul role="list" className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {[...Object.entries(widerPlaces), [PLACE_UNKNOWN, { name: 'Not known' }] as const].map(
            ([place, { name }]) => (
              <li key={place} className="min-h-14 min-w-0">
                {button(place, name, name, 'border border-divider bg-surface text-ink')}
              </li>
            ),
          )}
        </ul>
      </div>
      <ul
        role="list"
        aria-label="What the shades mean"
        className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted"
      >
        {bands.map(({ to, tile }, index) => {
          const from = (bands[index - 1]?.to ?? 0) * max;
          return (
            <li key={to} className="flex items-center gap-2">
              <span aria-hidden="true" className={cx('size-4 rounded-sm', tile)} />
              {index === 0
                ? 'None'
                : `${index === 1 ? 'Up' : `${short(from)}`} to ${short(to * max)}`}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
