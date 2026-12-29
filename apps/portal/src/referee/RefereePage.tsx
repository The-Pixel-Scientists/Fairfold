// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a job candidate's referee gives their reference (ADR 0095).

import {
  declineReference,
  giveReference,
  peopleMessages,
  readRefereePage,
} from '@pixel-scientists/people/contracts';

import { callApi } from '../api.ts';
import { ReferencePage } from './ReferencePage.tsx';
import type { RefereeLink } from './ReferencePage.tsx';

const ANONYMOUS = { anonymous: true } as const;
const read = (link: RefereeLink) => callApi(readRefereePage, { body: link }, ANONYMOUS);

export default function RefereePage() {
  return (
    <ReferencePage
      read={read}
      give={(link, answers) => callApi(giveReference, { body: { ...link, answers } }, ANONYMOUS)}
      decline={(link) => callApi(declineReference, { body: link }, ANONYMOUS)}
      oneAnswer={peopleMessages.oneAnswer}
      nameOf={({ candidate }) => candidate}
      why={({ candidate, organisation, job }) => (
        <>
          {candidate} has applied to {organisation} for this job: {job}. Your name was given as
          someone who can speak about them.
        </>
      )}
      readers={({ candidate, organisation }) => (
        <>
          <p className="text-body text-ink">
            Only the people at {organisation} who manage applications can read it. It is given in
            confidence: {candidate} is not shown it here. People can ask an organisation for what it
            holds about them, so write only what is fair and what you know to be true.
          </p>
          <p className="text-body text-ink">
            Please do not write about their health or time off sick. {organisation} deletes your
            reference, your name and your email address when it deletes their application.
          </p>
        </>
      )}
    />
  );
}
