// SPDX-License-Identifier: AGPL-3.0-or-later

import { DataTable, Link } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { Dimension, FactRow, Facts, MapView } from '../contracts/index.ts';
import { funderPath, GRANTS_PATH, withChoices } from './paths.ts';
import { dimensionWords, money, number } from './words.ts';

/** A row's own choice, added to the ones already made, for the grants behind its figures. */
export function narrowed(choices: MapView, by: Dimension, key: string): MapView {
  const rest = { ...choices };
  delete rest.by;
  switch (by) {
    case 'place':
      return { ...rest, place: key as MapView['place'] };
    case 'theme':
      return { ...rest, theme: key };
    case 'funder':
      return { ...rest, funder: key };
    case 'size':
      return { ...rest, size: Number(key) };
    case 'year':
      return { ...rest, from: Number(key), to: Number(key) };
  }
}

const share = (part: number, whole: number) =>
  whole === 0 ? '–' : `${String(Math.round((part / whole) * 100))}%`;

/** The same facts as the map, a row for each place, theme, funder, size or year. */
export function FactsTable({ facts, choices }: { facts: Facts; choices: MapView }) {
  const { by, currency, total, hasOwn } = facts;
  const words = dimensionWords[by];
  const columns: readonly Column<FactRow>[] = [
    {
      key: 'label',
      header: words.one,
      rowHeader: true,
      cell: (row) => (
        <span className="block max-w-80 min-w-32 wrap-anywhere whitespace-normal">
          {by === 'funder' ? <Link to={funderPath(row.key)}>{row.label}</Link> : row.label}
        </span>
      ),
    },
    {
      key: 'grants',
      header: "Others' grants",
      align: 'end',
      cell: (row) =>
        row.grants === 0 ? (
          '0'
        ) : (
          <Link to={withChoices(GRANTS_PATH, narrowed(choices, by, row.key))}>
            {number(row.grants)}
            <span className="sr-only"> grants: {row.label}</span>
          </Link>
        ),
    },
    {
      key: 'amount',
      header: "Others' money",
      align: 'end',
      cell: (row) => money(row.amountMinor, currency),
    },
    {
      key: 'share',
      header: 'Share',
      align: 'end',
      cell: (row) => share(row.amountMinor, total.amountMinor),
    },
    ...(hasOwn
      ? ([
          {
            key: 'ownGrants',
            header: 'Our grants',
            align: 'end',
            cell: (row) => number(row.ownGrants),
          },
          {
            key: 'ownAmount',
            header: 'Our money',
            align: 'end',
            cell: (row) => money(row.ownAmountMinor, currency),
          },
        ] satisfies Column<FactRow>[])
      : []),
  ];
  return (
    <DataTable
      caption={`Who funds what, by ${words.one.toLowerCase()}`}
      captionHidden
      columns={columns}
      rows={facts.rows}
      rowKey={(row) => row.key}
      empty="No grants match these choices."
    />
  );
}
