// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who works on a submitted application (#242): its applicant, the
// colleagues they invited, and every time it changed hands. A member who
// may triage approves or declines a colleague's ask to take it over, or
// makes a colleague the applicant themselves, as when the applicant has
// left the organisation. The panel shows only once someone besides the
// applicant has been on it.

import { call } from '@pixel-scientists/domain/api';
import { Button, Dialog, Panel, Tag, useCan, useLoad } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  colleagueStates,
  decideHandover,
  getSubmissionColleagues,
  handoverStates,
  moveApplication,
} from '../../contracts/index.ts';
import type { SubmissionColleagues } from '../../contracts/index.ts';
import { problemLines } from '../assessment/problems.ts';
import { formatMoment } from '../programme/format.ts';
import { useNotice } from '../submissions/adjustments/useNotice.tsx';

export const loadColleagues = (submissionId: string) =>
  call(getSubmissionColleagues, { params: { submissionId } });

type Colleague = SubmissionColleagues['colleagues'][number];

const someone = (name: string | null) => name ?? 'Someone with no name on record';

function Body({ submissionId, initial }: { submissionId: string; initial: SubmissionColleagues }) {
  const [people, setPeople] = useState(initial);
  const [moving, setMoving] = useState<Colleague | null>(null);
  const [failure, setFailure] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const { notice, say, focus } = useNotice();
  const canTriage = useCan('grants.applications.triage');
  const waiting = people.handovers.find(({ state }) => state === 'waiting');

  async function act(change: () => Promise<void>, words: string) {
    if (pending) return;
    setPending(true);
    setFailure([]);
    try {
      await change();
      setPeople(await loadColleagues(submissionId));
      say(words);
      focus();
    } catch (problem) {
      setFailure(problemLines(problem));
    } finally {
      setPending(false);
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
      <p className="text-body text-ink">
        Applicant: <span className="font-medium">{someone(people.applicant.name)}</span>
      </p>
      {waiting !== undefined && (
        <div className="flex flex-col items-start gap-2 rounded-md border border-warning bg-warning-soft p-3">
          <p className="text-body text-ink">
            {someone(waiting.to.name)} asked to become the applicant,{' '}
            {formatMoment(waiting.requestedAt)}. Check with the organisation first.
          </p>
          {canTriage && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                aria-disabled={pending || undefined}
                onClick={() =>
                  void act(
                    async () => {
                      await call(decideHandover, {
                        params: { handoverId: waiting.id },
                        body: { approve: true },
                      });
                    },
                    `${someone(waiting.to.name)} is now the applicant.`,
                  )
                }
              >
                Approve
              </Button>
              <Button
                aria-disabled={pending || undefined}
                onClick={() =>
                  void act(async () => {
                    await call(decideHandover, {
                      params: { handoverId: waiting.id },
                      body: { approve: false },
                    });
                  }, 'Ask declined.')
                }
              >
                Decline
              </Button>
            </div>
          )}
        </div>
      )}
      {people.colleagues.length > 0 && (
        <ul className="flex flex-col gap-3">
          {people.colleagues.map((colleague) => (
            <li
              key={colleague.id}
              className="flex flex-col items-start gap-1 border-t border-divider pt-3 first:border-t-0 first:pt-0"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">
                  {colleague.name ?? colleague.email ?? someone(null)}
                </span>
                <Tag tone={colleague.state === 'working' ? 'success' : 'neutral'}>
                  {colleagueStates[colleague.state]}
                </Tag>
              </span>
              <span className="text-sm text-muted">
                {colleague.maySubmit ? 'Can submit for the organisation. ' : ''}
                {colleague.acceptedAt === null
                  ? `Invited ${formatMoment(colleague.invitedAt)}`
                  : `Since ${formatMoment(colleague.acceptedAt)}`}
              </span>
              {canTriage && people.open && colleague.state === 'working' && (
                <Button
                  onClick={() => {
                    setMoving(colleague);
                  }}
                >
                  Make applicant
                  <span className="sr-only"> ({colleague.name ?? 'colleague'})</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {people.handovers.some(({ state }) => state !== 'waiting') && (
        <details className="text-sm text-muted">
          <summary className="cursor-pointer">Earlier changes of applicant</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {people.handovers
              .filter(({ state }) => state !== 'waiting')
              .map((handover) => (
                <li key={handover.id}>
                  {someone(handover.to.name)}: {handoverStates[handover.state]},{' '}
                  {formatMoment(handover.decidedAt ?? handover.requestedAt)}
                  {handover.decidedBy === null ? '' : ` by ${handover.decidedBy}`}
                </li>
              ))}
          </ul>
        </details>
      )}
      <Dialog
        open={moving !== null}
        onOpenChange={(open) => {
          if (!open) setMoving(null);
        }}
        title="Make them the applicant?"
        description={
          moving === null
            ? undefined
            : `${someone(moving.name)} becomes the applicant and decides who works on it. ${someone(people.applicant.name)} stays on as a colleague who can submit. Check with the organisation first.`
        }
        actions={
          <>
            <Button
              variant="primary"
              aria-disabled={pending || undefined}
              onClick={() => {
                const target = moving;
                if (target === null) return;
                void act(
                  async () => {
                    await call(moveApplication, {
                      params: { submissionId },
                      body: { colleagueId: target.id },
                    });
                    setMoving(null);
                  },
                  `${someone(target.name)} is now the applicant.`,
                );
              }}
            >
              Make applicant
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setMoving(null);
              }}
            >
              Cancel
            </Button>
          </>
        }
      />
    </>
  );
}

/** Who works on a submitted application, once anyone besides its applicant has. */
export function ColleaguesPanel({ submissionId }: { submissionId: string }) {
  const { state } = useLoad(loadColleagues, submissionId);
  if (state.status !== 'ready') return null;
  const { colleagues, handovers } = state.value;
  if (colleagues.length === 0 && handovers.length === 0) return null;
  return (
    <Panel title="Who is working on this">
      <Body key={submissionId} submissionId={submissionId} initial={state.value} />
    </Panel>
  );
}
