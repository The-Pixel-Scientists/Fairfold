// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The page after "Submit application": it says it worked, what happens next,
// and that nothing more is needed. It shows the status the applicant is allowed
// to see and nothing from inside the funder (architecture rule 8).

import type { Application } from '@pixel-scientists/grants/contracts';
import { AnswerView, Link, buttonLook, useParams } from '@pixel-scientists/ui';

import { useFunderName } from '../funder.tsx';
import { APPLICATIONS_PATH, applicationPath, refereesPath } from '../paths.ts';
import { AssistedPanel, MonitoringOffer } from './afterSubmit.tsx';
import { downloadHref } from './files.ts';
import { dateAndTimeOf } from './format.ts';
import { helpers } from './helpers.ts';
import { MessagesLink } from './messagesLink.tsx';
import { ApplyPage, ApplyScreen, Block, Steps } from './parts.tsx';
import { ProfileShare } from './ProfileShare.tsx';
import { StatusWord } from './status.tsx';
import type { View } from './parts.tsx';
import { useApplicationFilesRead } from './reads.ts';
import type { ApplicationWithFiles } from './reads.ts';
import {
  loadingApplication,
  nameOf,
  noApplication,
  placeOf,
  statusView,
  toApplications,
} from './views.tsx';

const steps = [
  {
    title: 'We check your application',
    text: 'We check that it is complete and fits the programme.',
  },
  {
    title: 'People read your application',
    text: 'The funder reads every application and compares them fairly.',
  },
  {
    title: 'You hear our decision',
    text: 'We email you when the decision is ready, and you can read it in Your applications. We tell nobody else first.',
  },
];

function Tick() {
  return (
    <span
      aria-hidden="true"
      className="grid size-12 place-items-center rounded-full bg-success-soft text-success"
    >
      <svg
        viewBox="0 0 16 16"
        className="size-6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3.5 8.5l3 3 6-6.5" />
      </svg>
    </span>
  );
}

function Sent({ application }: { application: Application }) {
  const funder = useFunderName();
  const { changesSentAt } = application;
  return (
    <div className="flex flex-col gap-6 rounded-lg border border-divider bg-surface p-6 shadow-(--shadow-raised) sm:p-8">
      <Tick />
      <p className="max-w-prose text-lg text-ink">
        Thank you. {funder ?? 'The funder'} has received{' '}
        {changesSentAt === undefined ? 'your application' : 'the changes to your application'} for{' '}
        {nameOf(application)}.
      </p>
      <dl className="grid gap-x-8 gap-y-4 border-y border-divider py-5 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <dt className="text-sm font-medium text-muted">Organisation</dt>
          <dd className="text-body text-ink [overflow-wrap:anywhere]">
            {application.organisation.name}
          </dd>
        </div>
        {application.submittedAt !== null && (
          <div className="flex flex-col gap-1">
            <dt className="text-sm font-medium text-muted">
              {changesSentAt === undefined ? 'Sent' : 'First sent'}
            </dt>
            <dd className="text-body text-ink">
              {dateAndTimeOf(application.submittedAt)}
              {application.late === true && ', marked as late because the deadline had passed'}
            </dd>
          </div>
        )}
        {changesSentAt !== undefined && (
          <div className="flex flex-col gap-1">
            <dt className="text-sm font-medium text-muted">Changes sent</dt>
            <dd className="text-body text-ink">{dateAndTimeOf(changesSentAt)}</dd>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <dt className="text-sm font-medium text-muted">Status</dt>
          <dd className="text-body text-ink">
            <StatusWord status={application.status} winners={application.round.namesWinners} />
          </dd>
        </div>
      </dl>
      <p className="text-lg font-semibold text-ink">You do not need to do anything now.</p>
    </div>
  );
}

/** The files that were sent, by question, each a link to download it. Nothing when there are none. */
function SentFiles({ application, files }: ApplicationWithFiles) {
  const asked = new Set(files.map(({ fieldId }) => fieldId));
  const sections = application.form.definition.sections.map((section) => ({
    ...section,
    fields: section.fields.filter((field) => asked.has(field.id)),
  }));
  if (files.length === 0) return null;
  return (
    <Block title="Files you sent">
      <AnswerView
        sections={sections}
        visible={sections.flatMap(({ fields }) => fields)}
        answers={{}}
        helpers={helpers}
        files={files}
        hrefFor={(id) => downloadHref(application.id, id)}
        headingLevel="h3"
      />
    </Block>
  );
}

function submittedView(loaded: ApplicationWithFiles): View {
  const { application } = loaded;
  const { status } = application;
  if (status === 'in_progress') {
    return {
      heading: {
        title: 'Your application',
        ...placeOf(application),
        intro: <p>You have not sent this application yet.</p>,
      },
      body: (
        <div>
          <Link to={applicationPath(application.id)} {...buttonLook('primary', 'w-full sm:w-auto')}>
            Continue application
          </Link>
        </div>
      ),
    };
  }
  if (status === 'submitted' || status === 'under_review') {
    return {
      heading: {
        title: 'Application submitted',
        about: nameOf(application),
        breadcrumbs: [
          { label: 'Your applications', to: APPLICATIONS_PATH },
          { label: 'Application submitted' },
        ],
      },
      body: (
        <>
          <Sent application={application} />
          <AssistedPanel application={application} />
          <SentFiles {...loaded} />
          <Block title="What happens next">
            <Steps steps={steps} />
          </Block>
          {(application.referees?.wanted ?? 0) > 0 && (
            <Block title="Your referees">
              <p className="max-w-prose text-body text-ink">
                We ask them for a reference only if we need one. You can change who you named until
                we have written to them.
              </p>
              <div>
                <Link
                  to={refereesPath(application.id)}
                  {...buttonLook('secondary', 'w-full sm:w-auto')}
                >
                  See your referees
                </Link>
              </div>
            </Block>
          )}
          <MonitoringOffer application={application} />
          <ProfileShare application={application} />
          <Block title="Messages">
            <p className="max-w-prose text-body text-ink">
              You can write to the funder about this application, and read what they write back.
            </p>
            <div>
              <MessagesLink applicationId={application.id} />
            </div>
          </Block>
          {toApplications}
        </>
      ),
    };
  }
  return statusView(application);
}

function Submitted() {
  const { applicationId = '' } = useParams();
  const { read, retry } = useApplicationFilesRead(applicationId);
  return (
    <ApplyPage
      read={read}
      retry={retry}
      loading={loadingApplication}
      missing={noApplication}
      view={submittedView}
    />
  );
}

/** What an application that has been sent looks like: `/applications/:applicationId/submitted`. */
export default function SubmittedPage() {
  return (
    <ApplyScreen>
      <Submitted />
    </ApplyScreen>
  );
}
