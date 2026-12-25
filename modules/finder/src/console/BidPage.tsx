// SPDX-License-Identifier: AGPL-3.0-or-later

import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  AddToCalendar,
  Button,
  Link,
  LongText,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  RecordTasksPanel,
  SummaryList,
  Tabs,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { SummaryItem } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { bidTaskRoutes } from '../contracts/index.ts';
import type { Bid } from '../contracts/index.ts';
import { BidBudget } from './BidBudget.tsx';
import { BidFiles, BidNotes, BidReports } from './BidPapers.tsx';
import { BidQuestions } from './BidQuestions.tsx';
import { loadBidHistory } from './history.ts';
import { loadBid } from './loaders.ts';
import { MoveBidDialog } from './MoveBidDialog.tsx';
import { Gate, LinkButton, Said, useParam } from './Page.tsx';
import { Due, StageTag } from './parts.tsx';
import { bidPath, BIDS_PATH, editBidPath, FINDER_PATH, funderPath, fundPath } from './paths.ts';
import { SignOffPanel } from './SignOffPanel.tsx';
import { formatDay, gapWords, money, number } from './words.ts';

const OVER = ['won', 'lost', 'dropped'];

function About({ bid }: { bid: Bid }) {
  const day = (term: string, on: string | null): SummaryItem[] =>
    on === null ? [] : [{ term, value: formatDay(on) }];
  const items: SummaryItem[] = [
    { term: 'Funder', value: <Link to={funderPath(bid.funder.id)}>{bid.funder.name}</Link> },
    ...(bid.fund === null
      ? []
      : [{ term: 'Fund', value: <Link to={fundPath(bid.fund.id)}>{bid.fund.name}</Link> }]),
    {
      term: 'Asks for',
      value: bid.askedMinor === null ? 'Not said yet' : money(bid.askedMinor, bid.currency),
    },
    { term: 'Looked after by', value: bid.owner.name ?? 'A former member' },
    {
      term: 'The funder must have it by',
      value:
        bid.deadlineOn === null ? 'No date' : <Due on={bid.deadlineOn} daysLeft={bid.daysLeft} />,
    },
    ...day('Sent', bid.sentOn),
    ...(bid.decidedOn === null ? day('Answer expected', bid.expectedOn) : []),
    ...(bid.startsOn === null && bid.endsOn === null
      ? []
      : [
          {
            term: 'When the work happens',
            value: `${bid.startsOn === null ? 'No start date' : formatDay(bid.startsOn)} to ${
              bid.endsOn === null ? 'no end date' : formatDay(bid.endsOn)
            }`,
          },
        ]),
    {
      term: 'In a few lines',
      value:
        bid.summary === null ? 'Not said' : <LongText label="the summary">{bid.summary}</LongText>,
    },
    { term: 'Started', value: formatDay(bid.createdAt) },
  ];
  return (
    <Panel
      title="About it"
      actions={
        bid.stage.kind === 'preparing' &&
        bid.deadlineOn !== null &&
        (bid.daysLeft ?? -1) >= 0 && (
          <AddToCalendar
            label="Add the deadline to your calendar"
            entries={[
              {
                id: `bid-${bid.id}`,
                title: `Bid due: ${bid.title}, ${bid.funder.name}`,
                when: { startsOn: bid.deadlineOn },
                to: bidPath(bid.id),
              },
            ]}
          />
        )
      }
    >
      <SummaryList items={items} />
    </Panel>
  );
}

function Result({ bid, onChange }: { bid: Bid; onChange: (() => void) | null }) {
  const { stage, awardedMinor, askedMinor, currency } = bid;
  const longText = (term: string, label: string, text: string | null) => ({
    term,
    value: text === null ? 'Nothing noted' : <LongText label={label}>{text}</LongText>,
  });
  return (
    <Panel
      title="How it went"
      actions={onChange !== null && <Button onClick={onChange}>Change the result</Button>}
    >
      <SummaryList
        items={[
          {
            term: stage.kind === 'dropped' ? 'Decided' : 'Heard',
            value: bid.decidedOn === null ? 'No date' : formatDay(bid.decidedOn),
          },
          ...(stage.kind === 'won' && awardedMinor !== null
            ? [
                {
                  term: 'Awarded',
                  value:
                    askedMinor === null || askedMinor === awardedMinor
                      ? money(awardedMinor, currency)
                      : `${money(awardedMinor, currency)}, of ${money(askedMinor, currency)} asked for`,
                },
              ]
            : []),
          { term: 'Main reason', value: bid.reason?.name ?? 'Not known' },
          longText('What the funder said', 'what the funder said', bid.feedback),
          longText('What to do again, or differently', 'what was learned', bid.learned),
        ]}
      />
    </Panel>
  );
}

function BidView({ bid, onChanged }: { bid: Bid; onChanged: (bid: Bid, words: string) => void }) {
  useRecordTitle(bid.title);
  const manage = useCan('finder.bids.manage');
  const [open, setOpen] = useState<'move' | 'result' | null>(null);
  const [changes, setChanges] = useState(0);
  const history = useCallback(
    (query: RecordHistoryQuery) => loadBidHistory({ id: bid.id, currency: bid.currency }, query),
    [bid.id, bid.currency],
  );
  const changed = (after: Bid, words: string) => {
    setChanges((before) => before + 1);
    onChanged(after, words);
  };
  const over = OVER.includes(bid.stage.kind);
  const written = bid.questions.length;
  return (
    <>
      <PageHeader
        title={bid.title}
        eyebrow={<StageTag stage={bid.stage} />}
        breadcrumbs={[
          { label: 'Bid Manager', to: FINDER_PATH },
          { label: 'Bids', to: BIDS_PATH },
          { label: bid.title },
        ]}
        actions={
          manage && (
            <>
              <LinkButton to={editBidPath(bid.id)}>Change</LinkButton>
              <Button
                variant="primary"
                onClick={() => {
                  setOpen('move');
                }}
              >
                Move
              </Button>
            </>
          )
        }
      />
      {bid.stage.kind === 'preparing' && bid.gaps.length > 0 && (
        <Notice title="Before it goes">
          <ul className="list-disc pl-5">
            {bid.gaps.map((gap) => (
              <li key={gap}>{gapWords[gap]}</li>
            ))}
          </ul>
        </Notice>
      )}
      {bid.stage.kind === 'preparing' && bid.gaps.length === 0 && manage && (
        <Notice tone="success" title="Ready to send">
          <p>{`Send it to ${bid.funder.name} the way they ask. Then use Move to record it as sent, so its result is followed up.`}</p>
        </Notice>
      )}
      <Tabs
        label="Parts of the bid"
        tabs={[
          {
            id: 'about',
            label: 'Overview',
            content: (
              <div className="flex flex-col gap-stack">
                {over && (
                  <Result
                    bid={bid}
                    onChange={
                      manage
                        ? () => {
                            setOpen('result');
                          }
                        : null
                    }
                  />
                )}
                {bid.stage.kind === 'won' && <BidReports bid={bid} onChanged={changed} />}
                <About bid={bid} />
                <SignOffPanel bid={bid} onChanged={changed} />
              </div>
            ),
          },
          {
            id: 'questions',
            label: written === 0 ? 'Questions' : `Questions (${number(written)})`,
            content: <BidQuestions bid={bid} onChanged={changed} />,
          },
          { id: 'budget', label: 'Budget', content: <BidBudget bid={bid} onChanged={changed} /> },
          {
            id: 'papers',
            label: 'Files and notes',
            content: (
              <div className="grid items-start gap-stack xl:grid-cols-2">
                <BidNotes bid={bid} onChanged={changed} />
                <BidFiles bid={bid} onChanged={changed} />
              </div>
            ),
          },
          {
            id: 'tasks',
            label: 'Tasks',
            content: (
              <RecordTasksPanel
                routes={{ list: bidTaskRoutes.listBidTasks, add: bidTaskRoutes.addBidTask }}
                params={{ bidId: bid.id }}
                record="this bid"
              />
            ),
          },
          {
            id: 'history',
            label: 'History',
            content: <RecordHistory key={changes} load={history} what="this bid" />,
          },
        ]}
      />
      {open !== null && (
        <MoveBidDialog
          bid={bid}
          resultOnly={open === 'result'}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(after) => {
            setOpen(null);
            changed(
              after,
              open === 'result' ? 'Result saved.' : `This bid is now in ${after.stage.name}.`,
            );
          }}
        />
      )}
    </>
  );
}

/** Holds the bid as it was last read, so a change shows at once and the tab stays open. */
function Held({ first }: { first: Bid }) {
  const [bid, setBid] = useState(first);
  const [notice, setNotice] = useState('');
  return (
    <>
      <Said notice={notice} problem="" />
      <BidView
        bid={bid}
        onChanged={(after, words) => {
          setBid(after);
          setNotice(words);
        }}
      />
    </>
  );
}

function Page() {
  const { state, retry } = useLoad(loadBid, useParam('bidId'));
  return (
    <WhenLoaded state={state} label="Loading the bid" retry={retry}>
      {(bid) => <Held key={bid.id} first={bid} />}
    </WhenLoaded>
  );
}

export default function BidPage() {
  return (
    <Gate permission="finder.bids.read" title="Bid">
      <Page />
    </Gate>
  );
}
