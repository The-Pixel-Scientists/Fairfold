// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A trustee's first page (#394): what is asked of them, the next meetings
// with their packs, and the groups they sit on.

import { getTrusteeHome } from '@pixel-scientists/governance/contracts';
import type { TrusteeHome } from '@pixel-scientists/governance/contracts';
import { buttonLook, Disclosure, Link, Notice, Stats } from '@pixel-scientists/ui';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { standaloneLink } from '../links.ts';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { HOME_PATH } from '../paths.ts';
import { homeCrumb } from '../party/parts.tsx';
import { BoardScreen, card, dayOf, MeetingCard, plural } from './parts.tsx';
import {
  BOARD_DECISIONS_PATH,
  BOARD_INTERESTS_PATH,
  BOARD_MEETINGS_PATH,
  BOARD_POLICIES_PATH,
  BOARD_PROPOSALS_PATH,
  boardProposalPath,
} from './paths.ts';

const read = () => callApi(getTrusteeHome, {});

function Asked({ home }: { home: TrusteeHome }) {
  const { proposals, policiesToRead, confirmationDue, confirmedOn, interests } = home;
  if (proposals.length === 0 && policiesToRead === 0 && !confirmationDue) {
    return (
      <Notice tone="success" title="Nothing is waiting for you">
        You have read the policies you are asked to, and your interests are up to date.
      </Notice>
    );
  }
  return (
    <ul role="list" className="flex flex-col gap-3">
      {proposals.map((proposal) => (
        <li key={proposal.id}>
          <Notice
            tone="warning"
            title={`Decide: ${proposal.title}`}
            // The title carries a name someone typed: a long unbroken word in it breaks.
            className="[overflow-wrap:anywhere]"
            action={
              <Link to={boardProposalPath(proposal.id)} {...buttonLook('primary')}>
                Answer <span className="sr-only">{proposal.title}</span>
              </Link>
            }
          >
            {proposal.board.name}. Answer by {dayOf(proposal.closesOn)}.
          </Notice>
        </li>
      ))}
      {confirmationDue && (
        <li>
          <Notice
            tone="warning"
            title="Confirm your interests"
            action={
              <Link to={BOARD_INTERESTS_PATH} {...buttonLook('primary')}>
                Check them
              </Link>
            }
          >
            {confirmedOn === null
              ? 'Tell us what you have to declare, or that you have nothing.'
              : `You last confirmed ${interests === 0 ? 'that you had none' : 'them'} on ${dayOf(confirmedOn)}.`}
          </Notice>
        </li>
      )}
      {policiesToRead > 0 && (
        <li>
          <Notice
            tone="warning"
            title={`${plural(policiesToRead, 'policy', 'policies')} for you to read`}
            action={
              <Link to={BOARD_POLICIES_PATH} {...buttonLook('primary')}>
                Read {policiesToRead === 1 ? 'it' : 'them'}
              </Link>
            }
          >
            Open each one, then say that you have read it.
          </Notice>
        </li>
      )}
    </ul>
  );
}

function Home({ home }: { home: TrusteeHome }) {
  return (
    <>
      <Block title="For you to do">
        <Asked home={home} />
      </Block>
      <Block title="Next meetings">
        {home.upcoming.length === 0 ? (
          <p className="text-body text-ink">No meetings are planned yet.</p>
        ) : (
          <ul role="list" className="flex flex-col gap-4">
            {home.upcoming.map((meeting) => (
              <MeetingCard key={meeting.id} meeting={meeting} today={home.today} />
            ))}
          </ul>
        )}
        <p>
          <Link to={BOARD_MEETINGS_PATH} className={standaloneLink}>
            See every meeting
          </Link>
        </p>
      </Block>
      <Block title="Look something up">
        <ul role="list" className="flex flex-col gap-2 text-body">
          {[
            [BOARD_DECISIONS_PATH, 'Decisions', 'what your groups decided, and when'],
            [
              BOARD_PROPOSALS_PATH,
              'Decisions between meetings',
              'what your groups are asked to decide now',
            ],
            [BOARD_POLICIES_PATH, 'Policies', 'the ones in force'],
            [BOARD_INTERESTS_PATH, 'Your interests', 'what you have declared'],
          ].map(([to = '', label, what]) => (
            <li key={to}>
              <Link to={to} className={standaloneLink}>
                {label}
              </Link>
              <span className="text-muted">: {what}</span>
            </li>
          ))}
        </ul>
      </Block>
      <Block title={home.boards.length === 1 ? 'Your group' : 'Your groups'}>
        {home.held > 0 && (
          <Stats
            label="Your meetings over the last year"
            items={[
              { label: 'Meetings held', value: home.held, detail: 'In the last year' },
              {
                label: 'You were at',
                value: home.present,
                detail: `${String(Math.round((home.present / home.held) * 100))}% of them`,
              },
            ]}
          />
        )}
        <ul role="list" className="flex flex-col gap-4">
          {home.boards.map((board) => (
            <li key={board.id} className={card}>
              <h3 className="text-lg font-semibold text-ink">{board.name}</h3>
              <p className="text-body text-muted">
                You are {board.role}
                {board.startedOn !== null && ` since ${dayOf(board.startedOn)}`}
                {board.termEndsOn !== null && `, until ${dayOf(board.termEndsOn)}`}.
              </p>
              {board.description !== '' && (
                <p className="max-w-prose text-body text-ink">{board.description}</p>
              )}
              <Disclosure
                label={
                  <>
                    Who sits on it ({board.members.length})
                    <span className="sr-only"> on {board.name}</span>
                  </>
                }
              >
                <ul className="flex flex-col gap-1 text-body">
                  {board.members.map((member, index) => (
                    <li key={index}>
                      {member.name ?? 'Name not on record'}
                      <span className="text-muted">, {member.role}</span>
                    </li>
                  ))}
                </ul>
              </Disclosure>
            </li>
          ))}
        </ul>
      </Block>
    </>
  );
}

export default function BoardHomePage() {
  const { read: state, retry } = useRead(read);
  return (
    <BoardScreen>
      <ReadPage
        title="Your board"
        breadcrumbs={[homeCrumb, { label: 'Your board' }]}
        intro={<p>Your meetings and their packs, what was decided, and what we need from you.</p>}
        read={state}
        retry={retry}
        missing={{
          text: 'You do not sit on any of our groups at the moment. If that is wrong, tell the person who invited you.',
          to: HOME_PATH,
          link: 'Go to your home page',
        }}
      >
        {(home) => <Home home={home} />}
      </ReadPage>
    </BoardScreen>
  );
}
