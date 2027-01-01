// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One thing a trustee's group is asked to decide between meetings
// (ADR 0091): what it is, how they answer, and what the group has asked
// about it. They see how many have answered and never who voted which way.

import {
  answerProposal,
  commentAsTrustee,
  getTrusteeProposal,
  voteChoices,
} from '@pixel-scientists/governance/contracts';
import type { TrusteeProposal, VoteChoice } from '@pixel-scientists/governance/contracts';
import {
  Button,
  Checkbox,
  ErrorSummary,
  Notice,
  RadioGroup,
  useLeaveGuard,
  useParams,
  useRecordTitle,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { Comments, COMMENT_SAVED, Said, useSaid } from './Comments.tsx';
import { answerWords, boardCrumb, BoardScreen, dayOf } from './parts.tsx';
import { BOARD_PROPOSALS_PATH } from './paths.ts';

type Props = {
  readonly proposal: TrusteeProposal;
  readonly onSaved: (next: TrusteeProposal, words: string) => void;
};

const choiceLabels: Readonly<Record<VoteChoice, string>> = {
  for: 'For',
  against: 'Against',
  abstained: 'Abstain',
  recused: 'Take no part',
};

function Answer({ proposal, onSaved }: Props) {
  const { conflict } = proposal;
  const [choice, setChoice] = useState<string>(proposal.choice ?? '');
  const [confirmed, setConfirmed] = useState(false);
  const opened = useOpened({ updatedAt: proposal.answeredAt });
  const voting = choice !== '' && choice !== 'recused';
  useLeaveGuard(choice !== (proposal.choice ?? ''));
  const form = useSubmit(['choice', 'conflictConfirmed'], async () => {
    const next = await opened(async (options) => {
      const answered = await callApi(
        answerProposal,
        {
          params: { proposalId: proposal.id },
          // An empty choice is refused by the contract, in its own words.
          body: {
            choice: choice,
            conflictConfirmed: voting && confirmed,
            reading: proposal.reading,
          },
        },
        options,
      );
      return { ...answered, updatedAt: answered.answeredAt };
    });
    setConfirmed(false);
    onSaved(next, `Your answer is in. ${answerWords[next.choice ?? 'recused']}`);
  });
  const conflictError = form.errorFor('conflictConfirmed');
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      {/* Takes focus, so a screen reader hears what is wrong: the button used to keep it. */}
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {conflict !== null && (
        <Notice tone="warning" title="You declared an interest in this">
          {conflict === 'stop'
            ? "This group's rule is that you then take no part. Choose Take no part."
            : 'Choose Take no part unless you are sure your rules let you vote.'}
        </Notice>
      )}
      <RadioGroup
        id="choice"
        name="choice"
        legend="How do you vote?"
        hint={`You can change your answer until the end of ${dayOf(proposal.closesOn)}.`}
        value={choice}
        onValueChange={setChoice}
        options={voteChoices
          .filter((value) => conflict !== 'stop' || value === 'recused')
          .map((value) => ({
            value,
            label: choiceLabels[value],
            ...(value === 'recused' ? { hint: 'Because of an interest you have.' } : {}),
          }))}
        error={form.errorFor('choice')}
      />
      {conflict === 'warn' && voting && (
        <div id="conflictConfirmed" tabIndex={-1} className="flex flex-col gap-1">
          {conflictError !== undefined && (
            <p className="text-body font-medium text-danger">
              <span className="sr-only">Error:</span> {conflictError}
            </p>
          )}
          <Checkbox
            label="I have an interest in this and still want to vote"
            checked={confirmed}
            onCheckedChange={setConfirmed}
            className="justify-start"
          />
        </div>
      )}
      <div className="flex flex-col items-start gap-3">
        <Button
          type="submit"
          variant="primary"
          className="w-full sm:w-auto"
          aria-disabled={form.pending || undefined}
        >
          {proposal.choice === null ? 'Send your answer' : 'Change your answer'}
        </Button>
      </div>
    </form>
  );
}

function Outcome({ proposal }: { proposal: TrusteeProposal }) {
  const { decision, votes, choice } = proposal;
  if (decision !== null) {
    return (
      <Notice tone="success" title={`${decision.outcome} on ${dayOf(decision.decidedOn)}`}>
        {votes !== null &&
          `${String(votes.for)} for, ${String(votes.against)} against, ${String(votes.abstained)} abstained. `}
        {choice === null ? 'You did not answer here.' : answerWords[choice]}
      </Notice>
    );
  }
  if (proposal.status === 'withdrawn') {
    return (
      <Notice tone="neutral" title="This was withdrawn">
        Nothing was decided, and there is nothing for you to do.
      </Notice>
    );
  }
  return (
    <Notice tone="info" title={`This closed on ${dayOf(proposal.closesOn)}`}>
      The outcome appears here once staff record it.{' '}
      {choice === null ? 'You did not answer here.' : answerWords[choice]}
    </Notice>
  );
}

function Proposal({ initial }: { initial: TrusteeProposal }) {
  const [proposal, setProposal] = useState(initial);
  const { said, say } = useSaid();
  const saved = (next: TrusteeProposal, words: string) => {
    setProposal(next);
    say(words);
  };
  return (
    <>
      <Said said={said} />
      {!proposal.open && <Outcome proposal={proposal} />}
      <Block title="What you are asked">
        <div className="max-w-prose whitespace-pre-line text-body leading-relaxed text-ink [overflow-wrap:anywhere]">
          {proposal.text}
        </div>
        {proposal.subjects.length > 0 && (
          <p className="text-body text-muted">About {proposal.subjects.join(', ')}</p>
        )}
      </Block>
      {proposal.open && (
        <Block title="Your answer">
          <p className="text-body text-ink">
            {proposal.answered} of {proposal.asked} have answered. The rest of the group sees how
            many, and not who voted which way. The staff who run the group see your answer.
          </p>
          <Answer
            key={`${proposal.choice ?? ''}-${proposal.answeredAt ?? ''}`}
            proposal={proposal}
            onSaved={saved}
          />
        </Block>
      )}
      <Comments
        comments={proposal.comments}
        open={proposal.open}
        send={async (text) => {
          const next = await callApi(commentAsTrustee, {
            params: { proposalId: proposal.id },
            body: { text },
          });
          saved(next, COMMENT_SAVED);
        }}
      />
    </>
  );
}

function LoadedProposal({ proposalId }: { proposalId: string }) {
  const read = useCallback(
    () => callApi(getTrusteeProposal, { params: { proposalId } }),
    [proposalId],
  );
  const { read: state, retry } = useRead(read);
  const proposal = state.status === 'ready' ? state.data : null;
  const title = proposal?.title ?? 'A decision for your group';
  // Which decision, in the title of the browser tab.
  useRecordTitle(proposal?.title);
  return (
    <ReadPage
      title={title}
      breadcrumbs={[
        boardCrumb,
        { label: 'Decisions between meetings', to: BOARD_PROPOSALS_PATH },
        { label: title },
      ]}
      intro={
        proposal !== null && (
          <p>
            {proposal.board.name}
            {proposal.open && `, to answer by ${dayOf(proposal.closesOn)}`}.
          </p>
        )
      }
      read={state}
      retry={retry}
      missing={{
        text: 'This is not something your groups are asked to decide.',
        to: BOARD_PROPOSALS_PATH,
        link: 'See what is',
      }}
    >
      {(loaded) => <Proposal initial={loaded} />}
    </ReadPage>
  );
}

export default function BoardProposalPage() {
  const proposalId = useParams()['proposalId'] ?? '';
  return (
    <BoardScreen name={proposalId}>
      <LoadedProposal proposalId={proposalId} />
    </BoardScreen>
  );
}
