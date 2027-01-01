// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending a submission back to its applicant for changes (issue 181). The
// panel says whether it is with the applicant now, lets a member who may
// triage send it back with a reason or take an open request back, and lists
// every earlier request: who asked, when, what the applicant was told, how it
// ended and which questions changed, with what each said before and after.

import { call } from '@pixel-scientists/domain/api';
import { questionsOf } from '@pixel-scientists/domain/forms';
import {
  AnswerView,
  Button,
  Dialog,
  FormField,
  LoadingState,
  Panel,
  Tag,
  Textarea,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import { useState } from 'react';
import type { SubmitEvent } from 'react';

import {
  cancelRevision,
  listRevisions,
  requestRevision,
  revisionClosings,
  revisionRequestSchema,
} from '../../../contracts/index.ts';
import type { Revision, RevisionList, Submission } from '../../../contracts/index.ts';
import { problemLines } from '../../assessment/problems.ts';
import { formatMoment } from '../../programme/format.ts';
import { useNotice } from '../adjustments/useNotice.tsx';
import { helpers } from '../detail/ApplicationTab.tsx';
import { downloadHref } from '../loaders.ts';

type Placed = Pick<Submission, 'id' | 'status' | 'organisation' | 'decision' | 'form'>;

export const loadRevisions = (submissionId: string) =>
  call(listRevisions, { params: { submissionId } });

/** The reason as the applicant read it, without the opening line every request shares. */
function reasonOf(message: string): string {
  const parts = message.split('\n\n');
  return parts.length > 1 ? parts.slice(1).join('\n\n') : message;
}

/** Each changed question with what it said before and what it says after, files included. */
function Compared({
  submission,
  answers: { before, after, files },
  unsent,
}: {
  submission: Placed;
  answers: NonNullable<Revision['answers']>;
  /** The changes were never sent, so the answers from before them still stand. */
  unsent: boolean;
}) {
  const sides = [
    {
      side: 'before',
      label: unsent ? 'Sent' : 'Before',
      answers: before as Record<string, unknown>,
    },
    {
      side: 'after',
      label: unsent ? 'Not sent' : 'After',
      answers: after as Record<string, unknown>,
    },
  ];
  // A question neither side holds is one staff may not read, or one no longer shown.
  const changed = questionsOf(submission.form.definition).filter(({ id }) =>
    sides.some(({ answers }) => Object.hasOwn(answers, id)),
  );
  if (changed.length === 0) {
    return <p className="text-body text-muted">You cannot see the answers that changed.</p>;
  }
  const sections = changed.map((field) => ({
    id: field.id,
    title: field.label,
    fields: sides.map(({ side, label }) => ({ ...field, id: `${field.id}_${side}`, label })),
  }));
  return (
    <AnswerView
      sections={sections}
      visible={sections.flatMap(({ fields }) => fields)}
      answers={Object.fromEntries(
        sides.flatMap(({ side, answers }) =>
          Object.entries(answers).map(([id, value]) => [`${id}_${side}`, value]),
        ),
      )}
      helpers={helpers}
      files={sides.flatMap(({ side, answers }) =>
        files
          .filter(({ id, fieldId }) => {
            const named = answers[fieldId];
            return Array.isArray(named) && named.includes(id);
          })
          .map((file) => ({ ...file, fieldId: `${file.fieldId}_${side}` })),
      )}
      hrefFor={(id) => downloadHref(submission.id, id)}
      noFiles="No files uploaded"
    />
  );
}

function Changed({ submission, revision }: { submission: Placed; revision: Revision }) {
  const [comparing, setComparing] = useState(false);
  if (revision.changedFields.length === 0) {
    return (
      <span className="text-sm text-muted">
        {revision.closing === null ? 'No answers changed yet.' : 'No answers changed.'}
      </span>
    );
  }
  const names = revision.changedFields.map(({ id, label }) => label ?? id);
  const unsent = revision.unsent === true;
  return (
    <>
      <span className="text-sm text-muted">
        {names.length === 1 ? 'Changed answer: ' : `${String(names.length)} answers changed: `}
        {names.join(', ')}
      </span>
      {unsent && (
        <span className="text-sm text-muted">
          The applicant had not sent {names.length === 1 ? 'this change' : 'these changes'}. The
          submission says what they last sent.
        </span>
      )}
      {revision.closing !== null && revision.answers === undefined && (
        <span className="text-sm text-muted">What they said before was not kept.</span>
      )}
      {revision.answers !== undefined && (
        <>
          <Button
            onClick={() => {
              setComparing(true);
            }}
          >
            {unsent ? 'See what was not sent' : 'See what changed'}
          </Button>
          <Dialog
            open={comparing}
            onOpenChange={setComparing}
            title={unsent ? 'What was not sent' : 'What changed'}
            description={
              unsent
                ? `What ${submission.organisation.name} last sent, and the changes they had not sent when you took the request back.`
                : `What ${submission.organisation.name} said before and after you sent the application back.`
            }
            actions={
              <Button
                variant="primary"
                data-autofocus
                onClick={() => {
                  setComparing(false);
                }}
              >
                Close
              </Button>
            }
          >
            {comparing && (
              <Compared submission={submission} answers={revision.answers} unsent={unsent} />
            )}
          </Dialog>
        </>
      )}
    </>
  );
}

function Item({ submission, revision }: { submission: Placed; revision: Revision }) {
  return (
    <li className="flex flex-col items-start gap-1 border-t border-divider pt-3 first:border-t-0 first:pt-0">
      <span className="flex flex-wrap items-center gap-2">
        {revision.closing === null ? (
          <Tag tone="warning">With the applicant</Tag>
        ) : (
          <Tag tone={revision.closing === 'resubmitted' ? 'success' : 'neutral'}>
            {revisionClosings[revision.closing]}
          </Tag>
        )}
        <span className="text-sm text-muted">
          Sent back by {revision.requestedBy.name ?? 'a team member'},{' '}
          {formatMoment(revision.requestedAt)}
        </span>
      </span>
      <p className="whitespace-pre-line text-body text-ink">{reasonOf(revision.message)}</p>
      {revision.closedAt !== null && (
        <span className="text-sm text-muted">
          {revision.closing === 'resubmitted' ? 'Sent again' : 'Taken back'}{' '}
          {formatMoment(revision.closedAt)}
          {revision.closing === 'cancelled' && revision.closedBy?.name
            ? ` by ${revision.closedBy.name}`
            : ''}
        </span>
      )}
      <Changed submission={submission} revision={revision} />
    </li>
  );
}

function SendBackForm({
  submission,
  onClose,
  onSent,
}: {
  submission: Placed;
  onClose: () => void;
  onSent: (list: RevisionList) => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [key] = useState(() => crypto.randomUUID());

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const checked = revisionRequestSchema.safeParse({ reason });
    setError(checked.success ? undefined : checked.error.issues[0]?.message);
    if (!checked.success) return;
    setPending(true);
    setFailure([]);
    try {
      onSent(
        await call(
          requestRevision,
          { params: { submissionId: submission.id }, body: checked.data },
          { idempotencyKey: key },
        ),
      );
    } catch (problem) {
      setFailure(problemLines(problem));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      className="flex flex-col gap-4"
    >
      {failure.length > 0 && (
        <p role="alert" className="font-medium text-danger">
          {failure.join(' ')}
        </p>
      )}
      <FormField
        id="revisionReason"
        label="What needs to change?"
        hint="The applicant gets this as a message from you, by email."
        error={error}
      >
        <Textarea
          rows={6}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          Send back
        </Button>
      </div>
    </form>
  );
}

function Body({
  submission,
  initial,
  onChanged,
}: {
  submission: Placed;
  initial: RevisionList;
  onChanged: () => void;
}) {
  const [list, setList] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<string[]>([]);
  const { notice, say, focus } = useNotice();
  const canTriage = useCan('grants.applications.triage');
  const { open } = list;
  /** Once the applicant has the decision, their answers stay as they are. */
  const decided = submission.decision?.released === true;

  async function takeBack(revisionId: string) {
    setFailure([]);
    try {
      setList(await call(cancelRevision, { params: { submissionId: submission.id, revisionId } }));
      say('Request for changes taken back. The applicant has been told.');
      focus();
      onChanged();
    } catch (problem) {
      setFailure(problemLines(problem));
    }
  }

  return (
    <>
      {notice}
      {failure.length > 0 && (
        <p role="alert" className="font-medium text-danger">
          {failure.join(' ')}
        </p>
      )}
      {open === null ? (
        <p className="text-body text-muted">
          {decided
            ? 'The applicant has the decision, so it can no longer be sent back.'
            : list.revisions.length === 0
              ? 'Never sent back. Send it back if the applicant needs to change their answers.'
              : 'With you. Earlier requests are below.'}
        </p>
      ) : (
        <p className="text-body text-ink">
          With the applicant for changes since {formatMoment(open.requestedAt)}. Their answers are
          open to them until they send them again.
        </p>
      )}
      {list.revisions.length > 0 && (
        <ul className="flex flex-col gap-3">
          {list.revisions.map((revision) => (
            <Item key={revision.id} submission={submission} revision={revision} />
          ))}
        </ul>
      )}
      {canTriage && submission.status === 'submitted' && !(decided && open === null) && (
        <div className="flex flex-wrap gap-2">
          {open === null ? (
            <Button
              onClick={() => {
                setAsking(true);
              }}
            >
              Send back for changes
            </Button>
          ) : (
            <Button
              onClick={() => {
                void takeBack(open.id);
              }}
            >
              Take back the request
            </Button>
          )}
        </div>
      )}
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title="Send back for changes?"
        description={`${submission.organisation.name} can change their answers and files, then send the application again. It stays in its stage meanwhile.`}
      >
        {asking && (
          <SendBackForm
            submission={submission}
            onClose={() => {
              setAsking(false);
            }}
            onSent={(next) => {
              setAsking(false);
              setList(next);
              say(`Sent back to ${submission.organisation.name} for changes.`);
              focus();
              onChanged();
            }}
          />
        )}
      </Dialog>
    </>
  );
}

function Revisions({ submission, onChanged }: { submission: Placed; onChanged: () => void }) {
  const { state, retry } = useLoad(loadRevisions, submission.id);
  return (
    <Panel title="Changes from the applicant">
      {state.status === 'loading' && <LoadingState label="Loading requests for changes" />}
      {state.status === 'failed' && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-body text-danger">{state.message}</p>
          <Button onClick={retry}>Try again</Button>
        </div>
      )}
      {state.status === 'ready' && (
        <Body submission={submission} initial={state.value} onChanged={onChanged} />
      )}
    </Panel>
  );
}

/** Whether the submission is with its applicant for changes, and every time it was sent back. */
export function RevisionsPanel({
  submission,
  onChanged,
}: {
  submission: Placed;
  /** Told once it is sent back or taken back, as the rest of the page goes by it. */
  onChanged: () => void;
}) {
  return <Revisions key={submission.id} submission={submission} onChanged={onChanged} />;
}
