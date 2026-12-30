// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changing the feedback on a decision that has been released (ADR 0115), and
// what it said before. The applicant reads the new words in the portal and is
// not emailed.

import {
  Button,
  Dialog,
  Disclosure,
  ErrorSummary,
  FormField,
  LoadingState,
  Textarea,
  useLoad,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { SubmitEvent } from 'react';

import { feedbackCorrectionInputSchema } from '../../contracts/index.ts';
import type { Decision } from '../../contracts/index.ts';
import { problemLines } from '../assessment/problems.ts';
import { formatMoment } from '../programme/format.ts';
import { Failure } from './Failure.tsx';
import { correct, loadCorrections } from './loaders.ts';
import { useStepUp } from './useStepUp.tsx';

const FEEDBACK_ID = 'corrected-feedback';
const WHY_ID = 'corrected-why';

type Problems = Partial<Record<'feedback' | 'why', string>>;

interface FormProps {
  submissionId: string;
  decision: Decision;
  onClose: () => void;
  onCorrected: () => void;
}

function CorrectionForm({ submissionId, decision, onClose, onCorrected }: FormProps) {
  const stepUp = useStepUp();
  const opened = useOpened({ updatedAt: decision.updatedAt ?? null });
  const [feedback, setFeedback] = useState(decision.feedback ?? '');
  const [why, setWhy] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<readonly string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFailure([]);
    const checked = feedbackCorrectionInputSchema.safeParse({ feedback, why });
    const found: Problems = {};
    for (const { path, message } of checked.error?.issues ?? []) {
      if (path[0] === 'feedback' || path[0] === 'why') found[path[0]] ??= message;
    }
    if (checked.success && checked.data.feedback === (decision.feedback ?? '')) {
      found.feedback = 'This is what the feedback says already. Change it first.';
    }
    setProblems(found);
    if (!checked.success || found.feedback !== undefined) {
      setAttempt((count) => count + 1);
      return;
    }
    setPending(true);
    try {
      const done = await stepUp.run(() =>
        opened((options) => correct(submissionId, checked.data, options)),
      );
      if (done !== null) onCorrected();
    } catch (error) {
      setFailure(problemLines(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <form
        noValidate
        onSubmit={(event) => {
          void submit(event);
        }}
        className="flex flex-col gap-4"
      >
        <ErrorSummary
          key={attempt}
          errors={[
            ...(problems.feedback ? [{ fieldId: FEEDBACK_ID, message: problems.feedback }] : []),
            ...(problems.why ? [{ fieldId: WHY_ID, message: problems.why }] : []),
          ]}
        />
        <Failure lines={failure} />
        <FormField
          id={FEEDBACK_ID}
          label="Feedback for the applicant"
          hint="They read this in the portal straight away, with the date it changed. Empty it to take the feedback away."
          error={problems.feedback}
        >
          <Textarea
            rows={5}
            value={feedback}
            onChange={(event) => {
              setFeedback(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField
          id={WHY_ID}
          label="Why it is changing"
          hint="For staff. The portal does not show it, but a copy of the applicant’s data has it."
          error={problems.why}
        >
          <Textarea
            rows={2}
            value={why}
            onChange={(event) => {
              setWhy(event.currentTarget.value);
            }}
          />
        </FormField>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
            Save the feedback
          </Button>
        </div>
      </form>
      {stepUp.dialog}
    </>
  );
}

/** Changes what the applicant was told with a released decision, or tells them something for the first time. */
export function CorrectFeedback({
  organisation,
  onCorrected,
  ...form
}: Omit<FormProps, 'onClose'> & { organisation: string }) {
  const [open, setOpen] = useState(false);
  const name = form.decision.feedback ? 'Correct the feedback' : 'Add feedback';
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        {name}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={name}
        description={`For ${organisation}. The decision itself stays as it was released, and nobody is emailed.`}
      >
        <CorrectionForm
          {...form}
          onClose={() => {
            setOpen(false);
          }}
          onCorrected={() => {
            setOpen(false);
            onCorrected();
          }}
        />
      </Dialog>
    </>
  );
}

function Earlier({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadCorrections, submissionId);
  if (state.status === 'loading') return <LoadingState label="Loading the earlier feedback" />;
  if (state.status === 'failed') {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-body text-danger">{state.message}</p>
        <Button onClick={retry}>Try again</Button>
      </div>
    );
  }
  return (
    <ol role="list" className="flex max-w-prose flex-col gap-4">
      {state.value.map(({ id, correctedAt, correctedBy, why, before }) => (
        <li key={id} className="flex flex-col gap-1 text-body text-ink [overflow-wrap:anywhere]">
          <p className="text-sm text-muted">
            Until {formatMoment(correctedAt)}, when {correctedBy ?? 'someone no longer here'}{' '}
            changed it
          </p>
          <p className="whitespace-pre-line">{before === '' ? 'No feedback.' : before}</p>
          {why !== '' && <p className="text-sm whitespace-pre-line">Why it changed: {why}</p>}
        </li>
      ))}
    </ol>
  );
}

/** That the feedback changed after the release, and what it said before. */
export function FeedbackChanges({
  submissionId,
  changedAt,
}: {
  submissionId: string;
  changedAt: string;
}) {
  return (
    <div className="flex flex-col items-start gap-1">
      <p className="text-sm text-muted">Feedback last changed on {formatMoment(changedAt)}.</p>
      <Disclosure label="What it said before">
        {/* Read again after each change. */}
        <Earlier key={changedAt} submissionId={submissionId} />
      </Disclosure>
    </div>
  );
}
