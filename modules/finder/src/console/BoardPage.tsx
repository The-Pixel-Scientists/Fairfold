// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Open bids by stage, side by side. A bid moves with its Move button, which
// asks what the next stage needs, so nothing is sent by dropping a card.

import {
  FormField,
  Link,
  PageHeader,
  Select,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useId, useState } from 'react';

import type { Bid, BidSummary, Board } from '../contracts/index.ts';
import { options } from './Fields.tsx';
import { loadBid, loadBoard, loadOwners } from './loaders.ts';
import { MoveBidDialog } from './MoveBidDialog.tsx';
import { Gate, RowButton, Said } from './Page.tsx';
import { MissingRates, NextDate } from './parts.tsx';
import { bidPath, BIDS_PATH, FINDER_PATH, withChoices } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { count, money, number, shortMoney } from './words.ts';

function Card({ bid, onMove }: { bid: BidSummary; onMove: (() => void) | null }) {
  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-divider bg-surface p-3">
      <p className="text-body font-medium break-words text-ink">
        <Link to={bidPath(bid.id)}>{bid.title}</Link>
      </p>
      <p className="text-sm break-words text-muted">{bid.funder.name}</p>
      <div className="flex flex-wrap items-end justify-between gap-2 text-sm text-ink">
        <NextDate bid={bid} />
        <span>
          {bid.askedMinor === null ? 'No amount yet' : money(bid.askedMinor, bid.currency)}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
        <span>{bid.owner.name ?? 'A former member'}</span>
        {onMove !== null && (
          <RowButton about={bid.title} onClick={onMove}>
            Move
          </RowButton>
        )}
      </div>
    </li>
  );
}

function BoardColumn({
  column: { stage, total, askedMinor, bids },
  currency,
  onMove,
}: {
  column: Board['columns'][number];
  currency: string;
  onMove: ((bid: BidSummary) => void) | null;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex w-72 shrink-0 flex-col gap-3 rounded-lg bg-sunken p-3"
    >
      <div>
        <h2 id={headingId} className="text-base font-semibold text-ink">
          {stage.name}
        </h2>
        <p className="text-sm text-muted">
          {count(total, 'bid')}
          {askedMinor > 0 && `, ${shortMoney(askedMinor, currency)}`}
        </p>
      </div>
      {bids.length > 0 && (
        <ul role="list" className="flex flex-col gap-2">
          {bids.map((bid) => (
            <Card
              key={bid.id}
              bid={bid}
              onMove={
                onMove === null
                  ? null
                  : () => {
                      onMove(bid);
                    }
              }
            />
          ))}
        </ul>
      )}
      {total > bids.length && (
        <p className="text-sm">
          <Link to={withChoices(BIDS_PATH, { show: stage.kind, stage: stage.id })}>
            See all {number(total)}
          </Link>
        </p>
      )}
    </section>
  );
}

/** The board shows a little of each bid, and a move needs all of it as it is now. */
function MoveCard({
  bidId,
  ...rest
}: {
  bidId: string;
  onClose: () => void;
  onSaved: (bid: Bid) => void;
}) {
  const { state, retry } = useLoad(loadBid, bidId);
  return (
    <WhenLoaded state={state} label="Loading the bid" retry={retry}>
      {(bid) => <MoveBidDialog bid={bid} {...rest} />}
    </WhenLoaded>
  );
}

function Page() {
  const write = useCan('finder.bids.manage');
  const [owner, setOwner] = useState('');
  const { state, retry } = useLoad(loadBoard, owner);
  const { state: owners } = useLoad(loadOwners);
  const [moving, setMoving] = useState<BidSummary | null>(null);
  const [notice, setNotice] = useState('');
  return (
    <>
      <PageHeader
        title="Board"
        description="Every open bid, by how far it has got."
        breadcrumbs={[{ label: 'Bid Manager', to: FINDER_PATH }, { label: 'Board' }]}
      >
        <SectionNav />
      </PageHeader>
      <Said notice={notice} problem="" />
      <FormField id="owner" label="Looked after by" className="max-w-72">
        <Select
          value={owner}
          onChange={(event) => {
            setOwner(event.currentTarget.value);
          }}
        >
          <option value="">Anyone</option>
          {options(owners.status === 'ready' ? owners.value.owners : [])}
        </Select>
      </FormField>
      <WhenLoaded state={state} label="Loading the board" retry={retry}>
        {({ columns, currency, missingRates }) =>
          columns.length === 0 ? (
            <p className="text-body text-muted">
              There are no stages yet. The overview offers the usual ones.
            </p>
          ) : (
            <>
              <MissingRates currencies={missingRates} />
              <div
                role="region"
                aria-label="Open bids by stage"
                tabIndex={0}
                className="relative flex items-start gap-4 overflow-x-auto pb-3"
              >
                {columns.map((column) => (
                  <BoardColumn
                    key={column.stage.id}
                    column={column}
                    currency={currency}
                    onMove={write ? setMoving : null}
                  />
                ))}
              </div>
            </>
          )
        }
      </WhenLoaded>
      {moving !== null && (
        <MoveCard
          key={moving.id}
          bidId={moving.id}
          onClose={() => {
            setMoving(null);
          }}
          onSaved={({ title, stage }) => {
            setMoving(null);
            setNotice(`${title} is now in ${stage.name}.`);
            retry();
          }}
        />
      )}
    </>
  );
}

export default function BoardPage() {
  return (
    <Gate permission="finder.bids.read" title="Board">
      <Page />
    </Gate>
  );
}
