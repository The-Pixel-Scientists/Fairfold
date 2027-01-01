// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The way to an award's own page, once the award is released, with how many
// things the funder is waiting for now: progress reports due soon, late or
// sent back, an agreement to accept, and conditions that hold back money. The count is a courtesy: a page that cannot
// read it still shows the link. Its words are the funder's own (Wording).

import { getApplicantAgreement, listApplicantReports } from '@pixel-scientists/grants/contracts';
import type {
  ApplicantAgreement,
  ApplicantOutcome,
  ApplicantReport,
  ApplicantStatus,
} from '@pixel-scientists/grants/contracts';
import { Link, Tag, buttonLook, useWording } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { grantPath } from '../paths.ts';
import { toMeet } from './heldPayments.ts';

/** Whether an application holds a released award, which has a page of its own. */
export const hasGrant = ({
  status,
  outcome,
}: {
  status: ApplicantStatus;
  outcome: ApplicantOutcome | null;
}): boolean => (status === 'awarded' || status === 'closed') && outcome?.result === 'accepted';

/**
 * Whether the funder is waiting for a report now: sent back, or not sent and
 * due soon or late. A report not due for a while is not yet something to do.
 */
export const reportWaiting = ({ state, step }: Pick<ApplicantReport, 'state' | 'step'>): boolean =>
  state === 'returned' ||
  (state === 'due' && (step === 'due_soon' || step === 'overdue' || step === 'escalate'));

/** Whether an agreement waits for this person: offered, and theirs to sign, and not signed yet. */
export const toSign = ({
  agreement,
  you,
  offerWithdrawn,
}: Pick<ApplicantAgreement, 'agreement' | 'you' | 'offerWithdrawn'>): boolean =>
  !offerWithdrawn && agreement?.state === 'offered' && you.maySign && !you.signed;

export interface GrantLinkProps {
  applicationId: string;
  /** Names the application for a screen reader, on a page that lists several. */
  of?: string;
  className?: string;
}

export function GrantLink({ applicationId, of, className }: GrantLinkProps) {
  const word = useWording();
  const read = useCallback(async () => {
    const params = { applicationId };
    const [reports, agreement] = await Promise.all([
      callApi(listApplicantReports, { params }).then(
        ({ reports: list }) => list.filter(reportWaiting).length,
        () => 0,
      ),
      callApi(getApplicantAgreement, { params }).then(
        (answer) => (toSign(answer) ? 1 : 0) + toMeet(answer).length,
        () => 0,
      ),
    ]);
    return reports + agreement;
  }, [applicationId]);
  const { read: counted } = useRead(read);
  const waiting = counted.status === 'ready' ? counted.data : 0;
  const name = word('award.overview');
  // One label, so a screen reader reads "Your grant, 2 to do" with no stray pause. What is to
  // do comes before the application's name, so the label holds the words on the button in
  // their order (WCAG 2.5.3) and speech control can find it by them.
  const label = `${name}${waiting > 0 ? `, ${String(waiting)} to do` : ''}${of === undefined ? '' : `, for ${of}`}`;
  return (
    <Link
      to={grantPath(applicationId)}
      aria-label={label}
      {...buttonLook('primary', className ?? 'w-full sm:w-auto')}
    >
      {name}{' '}
      {waiting > 0 && (
        <span className="ml-2">
          <Tag tone="warning">{waiting} to do</Tag>
        </span>
      )}
    </Link>
  );
}
