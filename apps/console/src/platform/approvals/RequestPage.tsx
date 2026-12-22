// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { idSchema } from '@pixel-scientists/domain';
import type { ApprovalRequestDetail } from '@pixel-scientists/domain/workflow';
import {
  ApprovalPanel,
  Link,
  NotFoundPage,
  PageHeader,
  WhenLoaded,
  hasPermission,
  useCan,
  useLoad,
  useParams,
  useSession,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Decision } from '@pixel-scientists/ui';
import { useState } from 'react';

import { useStepUp } from '../team/useStepUp.tsx';
import { NO_LONGER_AVAILABLE, isGone, readRequest, send } from './calls.ts';
import { APPROVALS_PATH } from './paths.ts';
import { requestLabel, shippedStep, subjectPage } from './steps.ts';

/** Names as a sentence: "A", "A or B", "A, B or C". */
const either = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names.at(-1) ?? ''}`;

/** Whose delegated authority the request was asked under, where a rule governs it (#329). */
function Authority({ authority }: { authority: ApprovalRequestDetail['authority'] }) {
  if (authority === null) return null;
  if (authority.approvers === null) {
    return (
      <p className="text-sm text-muted">
        Under your scheme of delegation this is for {either(authority.boards)} to decide. Approve it
        here once that decision is recorded.
      </p>
    );
  }
  const who = [
    ...(authority.roles.length === 0
      ? []
      : [
          `people with the ${either(authority.roles)} role${authority.roles.length > 1 ? 's' : ''}`,
        ]),
    ...(authority.teams.length === 0 ? [] : [`members of ${either(authority.teams)}`]),
  ];
  const count = authority.approvers;
  return (
    <p className="text-sm text-muted">
      Under your scheme of delegation this needs{' '}
      {count === 1 ? 'one approval' : `${String(count)} approvals`} from {who.join(' or ')}.
    </p>
  );
}

/** The panel's words for the step, where a tool ships it. */
const withStep = (step: ReturnType<typeof shippedStep>) => (step === undefined ? {} : { step });

function Request({ requestId }: { requestId: string }) {
  const { state, retry } = useLoad(readRequest, requestId);
  const { state: session } = useSession();
  const zone = useTenantTimeZone();
  const stepUp = useStepUp();
  const [current, setCurrent] = useState<ApprovalRequestDetail | null>(null);
  const memberId = session.status === 'ready' ? (session.session.activeMembership?.id ?? '') : '';
  const permissions = {
    permissions: session.status === 'ready' ? session.session.permissions : [],
  };

  /** Makes the decision. After a refusal the page reads the request again, so it never shows a stale state. */
  async function decide(decision: Decision, key: string): Promise<boolean> {
    try {
      const updated = await stepUp.run(() => send(requestId, decision, key));
      if (updated === null) return false;
      setCurrent(updated);
      return true;
    } catch (error) {
      await readRequest(requestId).then(setCurrent, () => undefined);
      if (isGone(error)) throw new ProblemError(404, NO_LONGER_AVAILABLE);
      throw error;
    }
  }

  return (
    <>
      <PageHeader
        title="Approval request"
        breadcrumbs={[{ label: 'Approvals', to: APPROVALS_PATH }, { label: 'Request' }]}
      />
      <WhenLoaded state={state} label="Loading the request" retry={retry}>
        {(request) => {
          const shown = current ?? request;
          const subject = subjectPage(shown);
          return (
            <>
              <h2 className="text-lg font-semibold tracking-tight text-ink">
                {requestLabel(shown)}
              </h2>
              {subject !== undefined &&
                (subject.needs === undefined || hasPermission(permissions, subject.needs) ? (
                  <p className="text-sm text-muted">
                    <Link to={subject.to}>{subject.label}</Link> to see what you are approving.
                  </p>
                ) : (
                  <p className="text-sm text-muted">
                    What you are approving is on a page none of your roles opens.
                  </p>
                ))}
              <Authority authority={shown.authority} />
              <ApprovalPanel
                request={shown}
                {...withStep(shippedStep(shown))}
                {...(subject?.decidedThere === undefined
                  ? {}
                  : { decidedElsewhere: subject.decidedThere })}
                memberId={memberId}
                givesRoles={hasPermission(permissions, 'platform.members.manage')}
                zone={zone}
                paused={stepUp.asking}
                onDecide={decide}
              />
              {stepUp.dialog}
            </>
          );
        }}
      </WhenLoaded>
    </>
  );
}

/** One approval request, with its history and the buttons this member may use. */
export default function RequestPage() {
  const allowed = useCan('platform.approvals.read');
  const id = idSchema.safeParse(useParams().requestId);
  return allowed && id.success ? (
    <div className="flex flex-col gap-stack">
      <Request requestId={id.data} />
    </div>
  ) : (
    <NotFoundPage />
  );
}
