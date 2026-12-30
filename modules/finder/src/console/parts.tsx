// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Pieces more than one page shows: a bid's stage, its next date, a table of
// bids, a table of funds, and what an amount added up leaves out.

import { DataTable, Link, Notice, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { BidSummary, FundSummary } from '../contracts/index.ts';
import { None } from './Page.tsx';
import { bidPath, funderPath, fundPath } from './paths.ts';
import {
  daysLeftWords,
  decisionWords,
  formatDay,
  fundStateTones,
  fundStateWords,
  kindTones,
  money,
  nextDate,
  range,
} from './words.ts';

export function StageTag({ stage }: { stage: BidSummary['stage'] }) {
  return <Tag tone={kindTones[stage.kind]}>{stage.name}</Tag>;
}

/** When something is due, in words that say how long is left, and louder once it is late. */
export function Due({ on, daysLeft }: { on: string; daysLeft: number | null }) {
  return (
    <span className="flex flex-col">
      <span>{formatDay(on)}</span>
      {daysLeft !== null && (
        <span className={daysLeft < 0 ? 'text-sm font-medium text-danger' : 'text-sm text-muted'}>
          {daysLeftWords(daysLeft)}
        </span>
      )}
    </span>
  );
}

export function NextDate({ bid }: { bid: BidSummary }) {
  const next = nextDate(bid);
  if (next === null) return <None words="No date" />;
  return bid.stage.kind === 'preparing' ? (
    <Due on={next.on} daysLeft={bid.daysLeft} />
  ) : (
    <span className="flex flex-col">
      <span>{formatDay(next.on)}</span>
      <span className="text-sm text-muted">{next.words}</span>
    </span>
  );
}

/** Says which bids an amount added up leaves out, for want of an exchange rate. */
export function MissingRates({ currencies }: { currencies: readonly string[] }) {
  if (currencies.length === 0) return null;
  return (
    <Notice tone="warning" title="Some bids are left out of the money">
      No exchange rate is recorded yet for {currencies.join(', ')}, so bids in{' '}
      {currencies.length === 1 ? 'it' : 'them'} are counted here with their money left out. Somebody
      who looks after your settings can record a rate in Settings, Currencies.
    </Notice>
  );
}

const bidColumns = (withFunder: boolean): readonly Column<BidSummary>[] => [
  {
    key: 'title',
    header: 'Bid',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">
        <Link to={bidPath(row.id)}>{row.title}</Link>
      </span>
    ),
  },
  ...(withFunder
    ? [
        {
          key: 'funder',
          header: 'Funder',
          cell: (row: BidSummary) => (
            <span className="flex max-w-72 min-w-40 flex-col wrap-anywhere whitespace-normal">
              <Link to={funderPath(row.funder.id)}>{row.funder.name}</Link>
              {row.fund !== null && <span className="text-sm text-muted">{row.fund.name}</span>}
            </span>
          ),
        },
      ]
    : []),
  { key: 'stage', header: 'Stage', cell: (row) => <StageTag stage={row.stage} /> },
  { key: 'next', header: 'Next date', cell: (row) => <NextDate bid={row} /> },
  {
    key: 'money',
    header: 'Asks for',
    align: 'end',
    cell: (row) => (
      <span className="flex flex-col">
        <span>
          {row.askedMinor === null ? (
            <None words="Not said" />
          ) : (
            money(row.askedMinor, row.currency)
          )}
        </span>
        {row.awardedMinor !== null && (
          <span className="text-sm text-muted">
            {money(row.awardedMinor, row.currency)} awarded
          </span>
        )}
      </span>
    ),
  },
  { key: 'owner', header: 'Looked after by', cell: (row) => row.owner.name ?? 'A former member' },
];

export function BidTable({
  caption,
  bids,
  empty,
  withFunder = true,
}: {
  caption: string;
  bids: readonly BidSummary[];
  empty: string;
  withFunder?: boolean;
}) {
  return (
    <DataTable
      caption={caption}
      captionHidden
      columns={bidColumns(withFunder)}
      rows={bids}
      rowKey={(row) => row.id}
      empty={empty}
    />
  );
}

/** What the newest fit check came to. A score never decides: the words beside it are somebody's. */
export function Fit({ fit }: { fit: FundSummary['fit'] }) {
  if (fit === null) return <None words="Not checked" />;
  return (
    <span className="flex flex-col">
      <span>{decisionWords[fit.decision]}</span>
      <span className="text-sm text-muted">
        {fit.ruledOut
          ? 'Ruled out'
          : fit.score === null
            ? 'No score'
            : `Fits ${String(fit.score)} out of 100`}
      </span>
    </span>
  );
}

const fundColumns = (withFunder: boolean): readonly Column<FundSummary>[] => [
  {
    key: 'name',
    header: 'Fund',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-96 min-w-48 wrap-anywhere whitespace-normal">
        <Link to={fundPath(row.id)}>{row.name}</Link>
      </span>
    ),
  },
  ...(withFunder
    ? [
        {
          key: 'funder',
          header: 'Funder',
          cell: (row: FundSummary) => (
            <span className="block max-w-72 min-w-40 wrap-anywhere whitespace-normal">
              <Link to={funderPath(row.funder.id)}>{row.funder.name}</Link>
            </span>
          ),
        },
      ]
    : []),
  {
    key: 'state',
    header: 'Now',
    cell: (row) => (
      <span className="flex flex-col items-start gap-1">
        {row.archived ? (
          <Tag>No longer followed</Tag>
        ) : (
          <Tag tone={fundStateTones[row.state]}>{fundStateWords[row.state]}</Tag>
        )}
        {row.closesOn !== null && (
          <span className="text-sm text-muted">
            {row.state === 'closed' ? 'Closed' : 'Closes'} {formatDay(row.closesOn)}
          </span>
        )}
      </span>
    ),
  },
  { key: 'range', header: 'Gives', cell: (row) => range(row) ?? <None words="Not said" /> },
  { key: 'fit', header: 'Fit', cell: (row) => <Fit fit={row.fit} /> },
  { key: 'bids', header: 'Open bids', align: 'end', cell: (row) => String(row.openBids) },
];

export function FundTable({
  caption,
  funds,
  empty,
  withFunder = true,
}: {
  caption: string;
  funds: readonly FundSummary[];
  empty: string;
  withFunder?: boolean;
}) {
  return (
    <DataTable
      caption={caption}
      captionHidden
      columns={fundColumns(withFunder)}
      rows={funds}
      rowKey={(row) => row.id}
      empty={empty}
    />
  );
}
