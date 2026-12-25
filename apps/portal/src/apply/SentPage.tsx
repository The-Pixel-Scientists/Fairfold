// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What was sent, read back as it was sent: every answer and file, against the
// form version the application was started on. It is the same for an
// application the applicant sent and one the funder sent for them.

import { visibleFields } from '@pixel-scientists/domain/forms';
import { AnswerView, Link, buttonLook, useParams } from '@pixel-scientists/ui';

import { useFunderName } from '../funder.tsx';
import { applicationPath } from '../paths.ts';
import { downloadHref } from './files.ts';
import { shownScreens, withFiles } from './form.ts';
import { dateOf } from './format.ts';
import { helpers } from './helpers.ts';
import { ApplyPage, ApplyScreen, PrintButton } from './parts.tsx';
import type { View } from './parts.tsx';
import { useApplicationFilesRead } from './reads.ts';
import type { ApplicationWithFiles } from './reads.ts';
import { loadingApplication, nameOf, noApplication, placeOf } from './views.tsx';

function sentView({ application, files }: ApplicationWithFiles, funder: string | null): View {
  const { definition } = application.form;
  const heading = {
    title: 'What was sent',
    ...placeOf(application, 'What was sent'),
  };
  if (application.status === 'in_progress' || application.submittedAt === null) {
    return {
      heading: { ...heading, intro: <p>You have not sent this application yet.</p> },
      body: (
        <div>
          <Link to={applicationPath(application.id)} {...buttonLook('primary', 'w-full sm:w-auto')}>
            Continue application
          </Link>
        </div>
      ),
    };
  }
  const answers = withFiles(definition, application.answers, files);
  return {
    heading: {
      ...heading,
      // The page is printed and kept, so it says which application it is, whose, and when it went.
      intro: (
        <p>
          {nameOf(application)}. Sent {funder === null ? '' : `to ${funder} `}on{' '}
          {dateOf(application.submittedAt)} for {application.organisation.name}. You cannot change
          these answers and files.
        </p>
      ),
    },
    body: (
      <>
        <AnswerView
          sections={shownScreens(definition, answers)}
          visible={visibleFields(definition, answers)}
          answers={answers}
          helpers={helpers}
          files={files}
          hrefFor={(id) => downloadHref(application.id, id)}
          headingLevel="h2"
        />
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap print:hidden">
          <PrintButton />
          <Link
            to={applicationPath(application.id)}
            {...buttonLook('secondary', 'w-full sm:w-auto')}
          >
            Back to your application
          </Link>
        </div>
      </>
    ),
  };
}

function Sent() {
  const { applicationId = '' } = useParams();
  const funder = useFunderName();
  const { read, retry } = useApplicationFilesRead(applicationId);
  return (
    <ApplyPage
      read={read}
      retry={retry}
      loading={loadingApplication}
      missing={noApplication}
      view={(loaded) => sentView(loaded, funder)}
    />
  );
}

/** What was sent: `/applications/:applicationId/sent`. */
export default function SentPage() {
  return (
    <ApplyScreen>
      <Sent />
    </ApplyScreen>
  );
}
