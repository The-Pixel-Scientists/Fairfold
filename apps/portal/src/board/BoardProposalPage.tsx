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
  FormField,
  formatWhen,
  Notice,
  RadioGroup,
  Tag,
  Textarea,
  useLeaveGuard,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { answerWords, boardCrumb, BoardScreen, card, dayOf } from './parts.tsx';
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
  const voting = choice !== '' && choice !== 'recused';
  useLeaveGuard(choice !== (proposal.choice ?? ''));
  const form = useSubmit(['choice', 'conflictConfirmed'], async () => {
    const next = await callApi(answerProposal, {
      params: { proposalId: proposal.id },
      // An empty choice is refused by the contract, in its own words.
      body: { choice: choice, conflictConfirmed: voting && confirmed },
    });
    setConfirmed(false);
    onSaved(next, `Your answer is in. ${answerWords[next.choice ?? 'recused']}`);
  });
  const conflictError = form.errorFor('conflictConfirmed');
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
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
            <p role="alert" className="text-body font-medium text-danger">
              {conflictError}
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
        {form.errors[0] !== undefined &&
          form.errorFor('choice') === undefined &&
          conflictError === undefined && (
            <p role="alert" className="text-body font-medium text-danger">
              {form.errors[0].message}
            </p>
          )}
      </div>
    </form>
  );
}

function Comments({ proposal, onSaved }: Props) {
  const [text, setText] = useState('');
  useLeaveGuard(text !== '');
  const form = useSubmit(['text'], async () => {
    const next = await callApi(commentAsTrustee, {
      params: { proposalId: proposal.id },
      body: { text },
    });
    setText('');
    onSaved(next, 'Your comment is there for the group to read.');
  });
  const { comments } = proposal;
  if (comments.length === 0 && !proposal.open) return null;
  return (
    <Block title="Questions and comments">
      {comments.length > 0 && (
        <ul role="list" className="flex flex-col gap-4">
          {comments.map((comment) => (
            <li key={comment.id} className={card}>
              <p className="flex flex-wrap items-center gap-2 text-body text-muted">
                <span className="font-semibold text-ink">
                  {comment.own ? 'You' : (comment.name ?? 'Name not on record')}
                </span>
                {comment.staff && <Tag tone="neutral">Staff</Tag>}
                <span>{formatWhen(comment.at)}</span>
              </p>
              <p className="max-w-prose whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">
                {comment.text}
              </p>
            </li>
          ))}
        </ul>
      )}
      {proposal.open && (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
          <FormField
            id="text"
            label="Ask a question or say something"
            hint="Everybody on the group and the staff who run it can read this, with your name."
            error={
              form.errorFor('text') ??
              (form.errors[0] === undefined ? undefined : form.errors[0].message)
            }
          >
            <Textarea
              rows={3}
              value={text}
              onChange={(event) => {
                setText(event.currentTarget.value);
              }}
            />
          </FormField>
          <div>
            <Button
              type="submit"
              className="w-full sm:w-auto"
              aria-disabled={form.pending || undefined}
            >
              Send it to the group
            </Button>
          </div>
        </form>
      )}
    </Block>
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
  const [said, setSaid] = useState({ words: '', count: 0 });
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (said.count > 0) status.current?.focus();
  }, [said.count]);
  const saved = (next: TrusteeProposal, words: string) => {
    setProposal(next);
    setSaid(({ count }) => ({ words, count: count + 1 }));
  };
  return (
    <>
      <p
        ref={status}
        tabIndex={-1}
        role="status"
        className="text-body font-medium text-success outline-none empty:hidden"
      >
        {said.words}
      </p>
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
      <Comments proposal={proposal} onSaved={saved} />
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
