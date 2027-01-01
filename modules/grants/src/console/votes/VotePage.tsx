// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One community vote (#119): what it needs next, what is on its ballot, who
// may vote, turnout, the count and the outcome, and its history.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  asProblem,
  Button,
  Link,
  LongText,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tabs,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
  SaidNotice,
} from '@pixel-scientists/ui';
import { hasChanged, useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useEffect, useRef, useState } from 'react';

import { getVoteHistory, moveVote, updateVote, voteStates } from '../../contracts/index.ts';
import type { VoteDetail, VoteMove } from '../../contracts/index.ts';
import { countOf, nameOf } from '../assessment/words.ts';
import { formatLocal, formatLocalDay, formatMoment } from '../programme/format.ts';
import { MomentFields } from '../programme/MomentFields.tsx';
import { useParam } from '../programme/Page.tsx';
import { roundPath } from '../programme/paths.ts';
import { refuse } from '../programme/problems.ts';
import { localFrom, momentOf } from '../programme/roundDraft.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { BallotPanel } from './BallotPanel.tsx';
import { AskFirst, box, FormFrame, useVoteForm } from './parts.tsx';
import type { OpenForm, PartProps, Slips } from './parts.tsx';
import { RegisterPanel } from './RegisterPanel.tsx';
import { ResultPanel } from './ResultPanel.tsx';
import { SlipsPage } from './SlipsPage.tsx';
import { TurnoutPanel } from './TurnoutPanel.tsx';
import { voteDraft } from './voteDraft.ts';
import { VoteForm } from './VoteForm.tsx';
import { kindWords, loadVote, number, share, stateTones, VOTES_PATH } from './words.ts';

const move = (vote: VoteDetail, body: VoteMove) =>
  call(moveVote, { params: { voteId: vote.id }, body });

function ExtendForm({ vote, setOpen, onSaved }: PartProps) {
  const [closes, setCloses] = useState(() => momentOf(vote.closesAt));
  const form = useVoteForm(['closesAt', 'closesAtTime'], async () => {
    const problems: Parameters<typeof refuse>[0][number][] = [];
    const closesAt = localFrom('closesAt', 'closing', closes, problems);
    refuse(problems);
    const saved = await move(vote, { to: 'extended', closesAt });
    onSaved(saved, `Voting now closes on ${formatLocal(saved.closesAt)}.`);
  });
  return (
    <FormFrame
      label="Give people longer to vote"
      form={form}
      submit="Move the closing time"
      onCancel={() => {
        setOpen(null);
      }}
    >
      <MomentFields
        id={box('closesAt')}
        word="New closing"
        value={closes}
        onChange={setCloses}
        dateError={form.errorFor(box('closesAt'))}
        timeError={form.errorFor(box('closesAtTime'))}
        zone={`In the ${vote.timeZone} time zone`}
      />
      <p className="text-body text-muted">A closing time can move later, and never earlier.</p>
    </FormFrame>
  );
}

/** What this vote needs next, and the buttons that move it on. */
function NextStep(props: PartProps) {
  const { vote, open, setOpen, canManage, run, busy, onSaved } = props;
  const { state } = vote;
  const press = (body: VoteMove, said: string) => () => {
    if (!busy) run(move(vote, body), said);
  };
  const cancel = (
    <AskFirst
      button="Cancel the vote"
      title="Cancel this vote?"
      confirm="Cancel the vote"
      onConfirm={async () => {
        onSaved(await move(vote, { to: 'cancelled' }), 'The vote is cancelled.');
      }}
    >
      {state === 'draft'
        ? 'It stays on the list as cancelled. You cannot bring it back.'
        : 'The voting page will say it was cancelled, no ballots will be counted, and you cannot bring it back.'}
    </AskFirst>
  );
  if (state === 'draft') {
    const ready = vote.toFinish.length === 0;
    return (
      <Panel title={ready ? 'Ready to set' : 'Before you set the vote'}>
        <div className="flex flex-col gap-4">
          {ready ? (
            <p className="max-w-prose text-body text-ink">
              Setting the vote fixes the ballot and makes the voting page public. Voting then opens
              by itself on {formatLocal(vote.opensAt)}.
            </p>
          ) : (
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body text-ink">
              {vote.toFinish.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {ready && (
                <Button
                  variant="primary"
                  aria-disabled={busy || undefined}
                  onClick={press({ to: 'set' }, 'The vote is set, and its page is public.')}
                >
                  Set the vote
                </Button>
              )}
              {cancel}
            </div>
          )}
        </div>
      </Panel>
    );
  }
  if (state === 'upcoming' || state === 'open') {
    return (
      <Panel
        title={
          state === 'open'
            ? `Voting closes on ${formatLocal(vote.closesAt)}`
            : `Voting opens on ${formatLocal(vote.opensAt)}`
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-body text-ink">
            The voting page is{' '}
            <a href={vote.publicUrl} target="_blank" rel="noreferrer" className="break-all">
              {vote.publicUrl.replace(/^https?:\/\//, '')}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            . {state === 'upcoming' && 'It shows the ballot now, and takes votes once they open.'}
          </p>
          {open === 'extend' && <ExtendForm {...props} />}
          {canManage && open !== 'extend' && (
            <div className="flex flex-wrap gap-2">
              <Button
                data-opens="extend"
                onClick={() => {
                  setOpen('extend');
                }}
              >
                Give people longer
              </Button>
              {state === 'upcoming' ? (
                <Button
                  aria-disabled={busy || undefined}
                  onClick={press({ to: 'draft' }, 'The vote is back to being set up.')}
                >
                  Undo setting it
                </Button>
              ) : (
                <AskFirst
                  button="Close voting now"
                  title="Close voting now?"
                  confirm="Close voting"
                  onConfirm={async () => {
                    onSaved(await move(vote, { to: 'closed' }), 'Voting is closed.');
                  }}
                >
                  {`It would otherwise close on ${formatLocal(vote.closesAt)}. You cannot open it again.`}
                </AskFirst>
              )}
              {cancel}
            </div>
          )}
        </div>
      </Panel>
    );
  }
  if (state === 'cancelled') {
    return <Notice title="This vote was cancelled">No ballots are counted.</Notice>;
  }
  if (state === 'published') {
    return (
      <Notice
        tone="success"
        title="The results are published"
        action={
          <a href={vote.publicUrl} target="_blank" rel="noreferrer">
            Open the voting page<span className="sr-only"> (opens in a new tab)</span>
          </a>
        }
      >
        Anybody can read them there. Nothing on this page changes now.
      </Notice>
    );
  }
  return null;
}

function DetailsForm({ vote, setOpen, onSaved }: PartProps) {
  const opened = useOpened(vote);
  return (
    <Panel title="How it works">
      <VoteForm
        label="Change how the vote works"
        initial={voteDraft(vote)}
        currency={vote.currency}
        zone={`In the ${vote.timeZone} time zone`}
        submit="Save"
        save={async (body) => {
          const saved = await opened((options) =>
            call(updateVote, { params: { voteId: vote.id }, body }, options),
          );
          onSaved(saved, 'The changes are saved.');
        }}
        onCancel={() => {
          setOpen(null);
        }}
      />
    </Panel>
  );
}

function DetailsPanel(props: PartProps) {
  const { vote, open, setOpen, canManage } = props;
  if (open === 'details') return <DetailsForm {...props} />;
  return (
    <Panel
      title="How it works"
      actions={
        canManage && vote.state === 'draft' ? (
          <Button
            data-opens="details"
            onClick={() => {
              setOpen('details');
            }}
          >
            Change<span className="sr-only"> how the vote works</span>
          </Button>
        ) : undefined
      }
    >
      <SummaryList
        items={[
          { term: 'Way of voting', value: kindWords(vote) },
          { term: 'Opens', value: formatLocal(vote.opensAt) },
          { term: 'Closes', value: formatLocal(vote.closesAt) },
          { term: 'Time zone', value: vote.timeZone },
          { term: 'Signing up', value: vote.signUp ? vote.eligibility : 'Off' },
          {
            term: 'Introduction',
            value:
              vote.introduction === '' ? 'Not given' : <LongText>{vote.introduction}</LongText>,
          },
          {
            term: 'Keeping the register',
            value: `${countOf(vote.keepVotersDays, 'day')} after voting closes`,
          },
          {
            term: 'Last changed',
            value: `${nameOf(vote.updatedBy.name)}, ${formatMoment(vote.updatedAt, vote.timeZone)}`,
          },
        ]}
      />
    </Panel>
  );
}

function Figures({ vote }: { vote: VoteDetail }) {
  const [latest] = vote.counts;
  const ballots = latest?.ballots ?? vote.turnout.reduce((sum, { ballots: cast }) => sum + cast, 0);
  const voters = latest?.voters ?? vote.register.voters;
  const { state } = vote;
  const begun = state !== 'draft' && state !== 'upcoming' && state !== 'cancelled';
  const over = begun && state !== 'open';
  return (
    <Stats
      label="The vote at a glance"
      items={[
        {
          label: 'On the ballot',
          value: number(vote.options.length),
          detail: kindWords(vote),
        },
        { label: 'Can vote', value: number(voters), detail: 'On the register' },
        {
          label: 'Ballots cast',
          value: number(ballots),
          detail: `Turnout ${share(ballots, voters)}`,
        },
        {
          label: over ? 'Closed' : 'Closes',
          value: formatLocalDay(vote.closesAt),
          detail: `${begun ? 'Opened' : 'Opens'} ${formatLocalDay(vote.opensAt)}`,
        },
      ]}
    />
  );
}

function History({ voteId }: { voteId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getVoteHistory, { params: { voteId }, query }),
    [voteId],
  );
  return <RecordHistory load={load} what="this vote" />;
}

/** The tab to open on: whatever the vote needs next. */
function firstTab({ state }: VoteDetail): string {
  if (state === 'draft') return 'ballot';
  return state === 'upcoming' || state === 'open' || state === 'cancelled' ? 'voters' : 'result';
}

function Whole({ loaded }: { loaded: VoteDetail }) {
  const canManage = useCan('grants.programmes.manage');
  const [vote, setVote] = useState(loaded);
  const [open, setOpen] = useState<OpenForm>(null);
  const [slips, setSlips] = useState<Slips | null>(null);
  const [said, setSaid] = useState('');
  const [saves, setSaves] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const status = useRef<HTMLElement>(null);
  // The button or form that saved is often gone, so the keyboard goes to the
  // line that says what happened.
  useEffect(() => {
    if (saves > 0) status.current?.focus();
  }, [saves]);
  // A form takes the place of its button, so the keyboard goes to the form's
  // first box, and back to the button for somebody who cancels.
  const opened = useRef<OpenForm>(null);
  useEffect(() => {
    const last = opened.current;
    opened.current = open;
    const next =
      open !== null
        ? '[data-open-form] :is(input, select, textarea)'
        : last !== null && document.activeElement === document.body
          ? `[data-opens="${last}"]`
          : null;
    if (next !== null) document.querySelector<HTMLElement>(next)?.focus();
  }, [open]);
  const onSaved = (saved: VoteDetail, words: string) => {
    setVote(saved);
    setOpen(null);
    setProblem('');
    setSaid(words);
    setSaves((count) => count + 1);
  };
  const run = (request: Promise<VoteDetail>, words: string) => {
    setSaid('');
    setProblem('');
    setBusy(true);
    request
      .then(
        (saved) => {
          onSaved(saved, words);
        },
        (error: unknown) => {
          setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
          // The buttons stand on the ballot as it was, so show the one a colleague left.
          return hasChanged(error) ? loadVote(vote.id).then(setVote) : undefined;
        },
      )
      .catch(() => undefined)
      .finally(() => {
        setBusy(false);
      });
  };
  const props: PartProps = {
    vote,
    open,
    setOpen,
    canManage,
    onSaved,
    run,
    busy,
    version: saves,
    refresh: async (words) => {
      onSaved(await loadVote(vote.id), words);
    },
    showSlips: setSlips,
  };
  if (slips !== null) {
    return (
      <SlipsPage
        vote={vote}
        slips={slips}
        onDone={() => {
          setSlips(null);
          setSaid(`${countOf(slips.codes.length, 'code')} added to the register.`);
          setSaves((count) => count + 1);
        }}
      />
    );
  }
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Community votes', to: VOTES_PATH }, { label: vote.title }]}
        title={vote.title}
        eyebrow={
          <>
            <Tag tone={stateTones[vote.state]}>{voteStates[vote.state]}</Tag>
            <span>{vote.programme.title}</span>
          </>
        }
        actions={canManage ? <Link to={roundPath(vote.round.id)}>Go to the round</Link> : undefined}
      />
      <div className="flex flex-col gap-6">
        <SaidNotice ref={status}>{said}</SaidNotice>
        {problem !== '' && (
          <p role="alert" className="text-body text-danger">
            {problem}
          </p>
        )}
        <Figures vote={vote} />
        <NextStep {...props} />
        <Tabs
          label="Parts of the vote"
          defaultTab={firstTab(vote)}
          tabs={[
            { id: 'ballot', label: 'Ballot', content: <BallotPanel {...props} /> },
            { id: 'voters', label: 'Voters', content: <RegisterPanel {...props} /> },
            { id: 'turnout', label: 'Turnout', content: <TurnoutPanel vote={vote} /> },
            { id: 'result', label: 'Count and outcome', content: <ResultPanel {...props} /> },
            { id: 'details', label: 'How it works', content: <DetailsPanel {...props} /> },
            { id: 'history', label: 'History', content: <History key={saves} voteId={vote.id} /> },
          ]}
        />
      </div>
    </>
  );
}

function Vote({ voteId }: { voteId: string }) {
  const { state, retry } = useLoad(loadVote, voteId);
  useRecordTitle(state.status === 'ready' ? state.value.title : undefined);
  if (state.status === 'ready') return <Whole key={state.value.id} loaded={state.value} />;
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Community votes', to: VOTES_PATH }, { label: 'Vote' }]}
        title="Community vote"
      />
      <WhenLoaded state={state} label="Loading the vote" retry={retry}>
        {() => null}
      </WhenLoaded>
    </>
  );
}

/** One community vote, for anyone who can read submissions; set up by those who manage programmes. */
export default function VotePage() {
  const voteId = useParam('voteId');
  return (
    <ReadPage title="Community vote">
      <Vote key={voteId} voteId={voteId} />
    </ReadPage>
  );
}
