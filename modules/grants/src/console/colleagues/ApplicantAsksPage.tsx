// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What applicants and grantees have asked staff for (#242), in one place:
// colleagues asking to take an application over, drafts included since
// staff cannot open a draft, and grantees asking to change their grant.
// A member who may triage approves or declines a handover here; an ask to
// change a grant is answered on the grant's own page.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  EmptyState,
  Link,
  PageHeader,
  Panel,
  useCan,
  useLoad,
  WhenLoaded,
  buttonClassName,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  decideHandover,
  listHandovers,
  listWaitingVariationRequests,
} from '../../contracts/index.ts';
import type { HandoverQueue, VariationRequestQueue } from '../../contracts/index.ts';
import { problemLines } from '../assessment/problems.ts';
import { grantPath } from '../finance/paths.ts';
import { formatMoment } from '../programme/format.ts';
import { useNotice } from '../submissions/adjustments/useNotice.tsx';
import { submissionPath } from '../submissions/paths.ts';
import { CHANGE_KINDS_PATH } from '../variation-requests/paths.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';

export const APPLICANT_ASKS_PATH = '/applicant-asks';

const TITLE = 'Asks from applicants';

interface Loaded {
  handovers: HandoverQueue;
  changes: VariationRequestQueue;
}

export async function loadAsks(): Promise<Loaded> {
  const [handovers, changes] = await Promise.all([
    call(listHandovers, {}),
    call(listWaitingVariationRequests, {}),
  ]);
  return { handovers, changes };
}

function Handovers({ initial }: { initial: HandoverQueue }) {
  const [queue, setQueue] = useState(initial);
  const [failure, setFailure] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const { notice, say, focus } = useNotice();
  const canTriage = useCan('grants.applications.triage');

  async function decide(handoverId: string, approve: boolean, words: string) {
    if (pending) return;
    setPending(true);
    setFailure([]);
    try {
      setQueue(await call(decideHandover, { params: { handoverId }, body: { approve } }));
      say(words);
      focus();
    } catch (problem) {
      setFailure(problemLines(problem));
    } finally {
      setPending(false);
    }
  }

  return (
    <Panel title="Asks to take an application over">
      {notice}
      {failure.length > 0 && (
        <p role="alert" className="font-medium text-danger">
          {failure.join(' ')}
        </p>
      )}
      {queue.handovers.length === 0 ? (
        <p className="text-body text-muted">None waiting.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {queue.handovers.map((handover) => {
            const to = handover.to ?? 'A colleague';
            const from = handover.from ?? 'the applicant';
            return (
              <li
                key={handover.id}
                className="flex flex-col items-start gap-2 border-t border-divider pt-4 first:border-t-0 first:pt-0"
              >
                <span className="font-medium text-ink">
                  {handover.submitted ? (
                    <Link to={submissionPath(handover.applicationId)}>
                      {handover.organisation || handover.round}
                    </Link>
                  ) : (
                    handover.organisation || handover.round
                  )}
                </span>
                <span className="text-body text-ink">
                  {to} asks to take over from {from}, {formatMoment(handover.requestedAt)}.{' '}
                  {handover.submitted ? '' : 'The application is still a draft. '}
                  {handover.round}.
                </span>
                {canTriage && (
                  <span className="flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      aria-disabled={pending || undefined}
                      onClick={() => void decide(handover.id, true, `${to} is now the applicant.`)}
                    >
                      Approve<span className="sr-only"> {to}’s ask</span>
                    </Button>
                    <Button
                      aria-disabled={pending || undefined}
                      onClick={() => void decide(handover.id, false, `${to}’s ask declined.`)}
                    >
                      Decline<span className="sr-only"> {to}’s ask</span>
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function Changes({ queue }: { queue: VariationRequestQueue }) {
  return (
    <Panel title="Asks to change a grant">
      {queue.requests.length === 0 ? (
        <p className="text-body text-muted">None waiting.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {queue.requests.map((request) => (
            <li
              key={request.id}
              className="flex flex-col items-start gap-1 border-t border-divider pt-3 first:border-t-0 first:pt-0"
            >
              <Link to={grantPath(request.submissionId)} className="font-medium">
                {request.grant}
              </Link>
              <span className="text-sm text-muted">
                {request.label}, asked {formatMoment(request.requestedAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Asks() {
  const { state, retry } = useLoad(loadAsks);
  const canManage = useCan('grants.programmes.manage');
  return (
    <>
      <PageHeader
        title={TITLE}
        description="Colleagues asking to become the applicant, and grantees asking to change their grant."
        actions={
          canManage && (
            <Link to={CHANGE_KINDS_PATH} className={buttonClassName()}>
              Kinds of change
            </Link>
          )
        }
      />
      <WhenLoaded state={state} label="Loading the asks" retry={retry}>
        {({ handovers, changes }) =>
          handovers.handovers.length === 0 && changes.requests.length === 0 ? (
            <EmptyState title="Nothing is waiting">
              <p>When an applicant or grantee asks for something, it shows here.</p>
            </EmptyState>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-2">
              <Handovers initial={handovers} />
              <Changes queue={changes} />
            </div>
          )
        }
      </WhenLoaded>
    </>
  );
}

/** What applicants and grantees have asked staff for: `/applicant-asks`. */
export default function ApplicantAsksPage() {
  return (
    <ReadPage title={TITLE}>
      <Asks />
    </ReadPage>
  );
}
