// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a grant applicant's referee gives their reference (ADR 0117). It
// does not promise that the applicant will never read it: whether a
// reference for a grant can be kept from them is for the organisation to
// decide when they ask.

import {
  publicApplicantReferenceRoutes as routes,
  referenceMessages,
} from '@pixel-scientists/grants/contracts';

import { callApi } from '../api.ts';
import { ReferencePage } from './ReferencePage.tsx';
import type { RefereeLink } from './ReferencePage.tsx';

const ANONYMOUS = { anonymous: true } as const;
const read = (link: RefereeLink) =>
  callApi(routes.readApplicantRefereePage, { body: link }, ANONYMOUS);

export default function ApplicantRefereePage() {
  return (
    <ReferencePage
      read={read}
      give={(link, answers) =>
        callApi(routes.giveApplicantReference, { body: { ...link, answers } }, ANONYMOUS)
      }
      decline={(link) => callApi(routes.declineApplicantReference, { body: link }, ANONYMOUS)}
      oneAnswer={referenceMessages.oneAnswer}
      nameOf={({ applicant }) => applicant}
      why={({ applicant, organisation, programme, named }) => (
        <>
          {applicant} has applied to {organisation} for a grant from this programme: {programme}.{' '}
          {named
            ? 'They gave your name as someone who can speak about them.'
            : `${organisation} would like to ask you about them.`}
        </>
      )}
      project={({ project }) => project}
      readers={({ applicant, organisation, named }) => (
        <>
          <p className="text-body text-ink">
            The people at {organisation} who process applications read it. {applicant} is not shown
            it here. People can ask an organisation for what it holds about them, and that may
            include what you write, so write only what is fair and what you know to be true.
          </p>
          {named && (
            <p className="text-body text-ink">
              {applicant} can see whether you have answered or said no, so that they can name
              someone else.
            </p>
          )}
          <p className="text-body text-ink">
            Please do not write about anyone’s health or private life. {organisation} keeps your
            reference, your name and your email address with the application until a year after the
            decision, or for another period it has set. Fairfold then deletes them. If you do not
            answer, they go 90 days after this link stops working. To have them taken out sooner,
            ask {organisation}.
          </p>
        </>
      )}
    />
  );
}
