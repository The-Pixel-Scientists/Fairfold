// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatMoney } from '@pixel-scientists/domain/platform';
import {
  Button,
  buttonClassName,
  Link,
  LoadingState,
  Notice,
  Panel,
  useCan,
  useLoad,
  SaidNotice,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import type { DecisionList, Submission } from '../../contracts/index.ts';
import { problemLines } from '../assessment/problems.ts';
import { formatMoment } from '../programme/format.ts';
import { loadConversations } from '../submissions/messages/loaders.ts';
import { conversationPath } from '../submissions/paths.ts';
import { AwardAuthority } from './AwardAuthority.tsx';
import { CorrectFeedback, FeedbackChanges } from './CorrectFeedback.tsx';
import { DecisionDialog } from './DecisionDialog.tsx';
import { loadDecisions } from './loaders.ts';
import { decisionsPath } from './paths.ts';
import { OutcomeTag } from './words.tsx';

type Placed = Pick<Submission, 'id' | 'status' | 'round' | 'feedbackGiven'>;

function Body({
  submission,
  initial,
  lastStage,
}: {
  submission: Placed;
  initial: DecisionList;
  lastStage: boolean;
}) {
  const [list, setList] = useState(initial);
  const [recording, setRecording] = useState(false);
  const [notice, setNotice] = useState('');
  const mayCorrect = useCan('grants.decisions.release');
  const row = list.submissions.find(({ submissionId }) => submissionId === submission.id) ?? null;
  const decision = row?.decision ?? null;
  const releasedAt = decision?.releasedAt ?? null;
  const reasons = (list.reasons ?? []).filter(({ key }) => decision?.reasons?.includes(key));

  /** Reads the round's decisions again after a change, and says what changed. */
  async function refresh(done: string) {
    try {
      setList(await loadDecisions(submission.round.id));
      setNotice(done);
    } catch (error) {
      setNotice(`${done} The panel could not be refreshed: ${problemLines(error).join(' ')}`);
    }
  }

  return (
    <>
      <SaidNotice>{notice}</SaidNotice>
      {decision === null ? (
        <p className="text-body text-muted">
          {submission.status === 'withdrawn'
            ? 'This submission was withdrawn, so it cannot be given a decision.'
            : 'No decision yet. Recording one keeps it private to staff.'}
        </p>
      ) : (
        <div className="flex flex-col items-start gap-1">
          <OutcomeTag decision={decision} />
          {decision.amount && (
            <p className="text-body text-ink">
              Award of {formatMoney(decision.amount)}
              {decision.amountNow && `, since changed to ${formatMoney(decision.amountNow)}`}
            </p>
          )}
          <p className="text-sm text-muted">
            {releasedAt === null && submission.status === 'withdrawn'
              ? 'The applicant withdrew before this was released, so it counts in no figure and pays nothing.'
              : releasedAt === null
                ? 'Private: the applicant sees nothing until decisions are released.'
                : `Released on ${formatMoment(releasedAt)}.`}
          </p>
          {decision.overScheduled && (
            <Notice
              tone="warning"
              title={
                decision.amount
                  ? `The payments scheduled add up to ${formatMoney(decision.overScheduled)}, more than this award`
                  : `Payments of ${formatMoney(decision.overScheduled)} are still scheduled`
              }
            >
              <p>
                {decision.amount
                  ? 'Lower them under Budget, countries and payments. None can be sent to be paid until they fit the award.'
                  : 'This decision makes no award, so none of them can be sent to be paid.'}
              </p>
            </Notice>
          )}
          {releasedAt !== null && <DecisionConversation submissionId={submission.id} />}
        </div>
      )}
      {reasons.length > 0 && (
        <div>
          <h3 className="text-body font-semibold text-ink">Reasons, for staff only</h3>
          <ul role="list" className="list-disc pl-6 text-body text-ink">
            {reasons.map(({ key, label }) => (
              <li key={key}>{label}</li>
            ))}
          </ul>
        </div>
      )}
      {decision?.feedback && (
        <div>
          <h3 className="text-body font-semibold text-ink">Feedback for the applicant</h3>
          <p className="max-w-prose text-body whitespace-pre-line text-ink [overflow-wrap:anywhere]">
            {decision.feedback}
          </p>
        </div>
      )}
      {decision?.feedbackChangedAt && (
        <FeedbackChanges submissionId={submission.id} changedAt={decision.feedbackChangedAt} />
      )}
      {row?.authority && (
        <AwardAuthority
          submissionId={row.submissionId}
          updatedAt={row.decision?.updatedAt ?? null}
          organisation={row.organisation.name}
          standing={row.authority}
          onChanged={(changed) => {
            void refresh(changed);
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {row && releasedAt === null && (
          <Button
            // The page's main button once the application has nowhere further to go and no decision.
            variant={lastStage && decision === null ? 'primary' : 'secondary'}
            onClick={() => {
              setRecording(true);
            }}
          >
            {decision ? 'Change decision' : 'Record decision'}
          </Button>
        )}
        {row && decision && releasedAt !== null && mayCorrect && (
          <CorrectFeedback
            submissionId={row.submissionId}
            organisation={row.organisation.name}
            decision={decision}
            onCorrected={() => {
              void refresh('Feedback saved. The applicant sees it in the portal now.');
            }}
          />
        )}
        <Link to={decisionsPath(submission.round.id)} className={buttonClassName()}>
          All decisions in this round
        </Link>
      </div>
      <DecisionDialog
        open={recording}
        onOpenChange={setRecording}
        row={row}
        range={list.round}
        reasons={list.reasons ?? []}
        onRecorded={(recorded) => {
          setRecording(false);
          void refresh(
            `Decision recorded for ${recorded.organisation.name}. Only staff can see it.`,
          );
        }}
      />
    </>
  );
}

function Decision({ submission, lastStage }: { submission: Placed; lastStage: boolean }) {
  const { state, retry } = useLoad(loadDecisions, submission.round.id);
  return (
    <Panel title="Decision">
      {state.status === 'loading' && <LoadingState label="Loading the decision" />}
      {state.status === 'failed' && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-body text-danger">{state.message}</p>
          <Button onClick={retry}>Try again</Button>
        </div>
      )}
      {state.status === 'ready' && (
        <Body submission={submission} initial={state.value} lastStage={lastStage} />
      )}
    </Panel>
  );
}

/**
 * A link to the conversation the release started with the applicant, where
 * the decision's email and any answer to it are kept. Nothing shows until
 * that email has gone, or where the conversations cannot be read.
 */
function DecisionConversation({ submissionId }: { submissionId: string }) {
  const { state } = useLoad(loadConversations, submissionId);
  if (state.status !== 'ready') return null;
  const started = state.value.conversations.find(({ about }) => about === 'decision');
  return started === undefined ? null : (
    <Link to={conversationPath(submissionId, started.id)}>
      Read the conversation about this decision
    </Link>
  );
}

/** A submission's decision, with a way to record or change it, beside its answers. Someone who cannot record decisions sees what the applicant was told, once it is released. */
export function DecisionPanel({
  submission,
  lastStage = false,
}: {
  submission: Placed;
  /** The submission is at its round's last stage, where a decision is what it needs. */
  lastStage?: boolean;
}) {
  if (useCan('grants.decisions.record')) {
    return <Decision key={submission.id} submission={submission} lastStage={lastStage} />;
  }
  return submission.feedbackGiven ? (
    <Panel title="Feedback given to the applicant">
      <p className="max-w-prose text-body whitespace-pre-line text-ink [overflow-wrap:anywhere]">
        {submission.feedbackGiven}
      </p>
    </Panel>
  ) : null;
}
