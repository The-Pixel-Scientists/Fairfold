// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What every page about one application shares: the heading while it loads,
// what to say when it is not there, its place in the breadcrumbs, and the
// pages that show where it stands.

import type { Application } from '@pixel-scientists/grants/contracts';
import { Link, buttonLook } from '@pixel-scientists/ui';
import type { BreadcrumbItem } from '@pixel-scientists/ui';

import {
  APPLICATIONS_PATH,
  applicationPath,
  messagesPath,
  outcomePath,
  peoplePath,
  sentPath,
} from '../paths.ts';
import { AssistedPanel, MonitoringOffer } from './afterSubmit.tsx';
import type { Heading, Missing, View } from './parts.tsx';
import { MessagesLink } from './messagesLink.tsx';
import { GrantLink, hasGrant } from './grantLink.tsx';
import { StatusTag, StatusWord } from './status.tsx';

export const loadingApplication: Heading = {
  title: 'Your application',
  breadcrumbs: [
    { label: 'Your applications', to: APPLICATIONS_PATH },
    { label: 'Your application' },
  ],
};

export const noApplication: Missing = {
  text: 'We cannot find this application. It may belong to someone else.',
  to: APPLICATIONS_PATH,
  link: 'Go to your applications',
};

/** The programme and round an application is for, as its pages name it: "Community Grants, Spring 2027". */
export const nameOf = ({ round }: Pick<Application, 'round'>): string =>
  `${round.programmeTitle}, ${round.title}`;

/** Your applications, then this application, then the page, if it is not the application itself. */
export function crumbs(application: Application, page?: string): BreadcrumbItem[] {
  return [
    { label: 'Your applications', to: APPLICATIONS_PATH },
    page === undefined
      ? { label: nameOf(application) }
      : { label: nameOf(application), to: applicationPath(application.id) },
    ...(page === undefined ? [] : [{ label: page }]),
  ];
}

/** Where a page about an application sits, and which application it is. */
export const placeOf = (application: Application, page?: string) => ({
  breadcrumbs: crumbs(application, page),
  about: nameOf(application),
});

/** Where a conversation about an application sits: under its messages. */
export const placeUnderMessages = (application: Application, page: string) => ({
  breadcrumbs: [
    ...crumbs(application).slice(0, 1),
    { label: nameOf(application), to: applicationPath(application.id) },
    { label: 'Messages', to: messagesPath(application.id) },
    { label: page },
  ],
  about: nameOf(application),
});

const applicationsLink = (
  <Link to={APPLICATIONS_PATH} {...buttonLook('secondary', 'w-full sm:w-auto')}>
    Go to your applications
  </Link>
);

export const toApplications = <div>{applicationsLink}</div>;

/** The way to a decision, once it is released. Before that there is nothing to link to. */
function ReadOutcome({
  application,
  quiet = false,
}: {
  application: Application;
  quiet?: boolean;
}) {
  if (application.outcome === null) return null;
  return (
    <Link
      to={outcomePath(application.id)}
      {...buttonLook(quiet ? 'secondary' : 'primary', 'w-full sm:w-auto')}
    >
      Read your outcome
    </Link>
  );
}

/** The page for someone who opens a draft's page after the application is sent or withdrawn. */
/** Whether the applicant may change its answers: a draft, or one sent back for changes. */
export const canChange = (application: Pick<Application, 'status'>): boolean =>
  application.status === 'in_progress' || application.status === 'changes_requested';

export function notDraft(application: Application): View {
  return {
    heading: {
      title: 'Your application',
      ...placeOf(application),
      intro: <p>You cannot change this application, because you have sent it or withdrawn it.</p>,
    },
    body: (
      <>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-muted">
          Status
          <StatusTag status={application.status} winners={application.round.namesWinners} />
        </p>
        <AssistedPanel application={application} />
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {hasGrant(application) ? (
            <GrantLink applicationId={application.id} />
          ) : (
            <ReadOutcome application={application} />
          )}
          <Link to={sentPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
            See your application
          </Link>
          {hasGrant(application) && <ReadOutcome application={application} quiet />}
          <MessagesLink applicationId={application.id} />
          {application.appliesAs !== 'individual' && (
            <Link to={peoplePath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
              Who is working on this
            </Link>
          )}
        </div>
        <MonitoringOffer application={application} />
      </>
    ),
  };
}

/** Where an application stands, in a line, with the way on to its outcome if one is released. */
export function statusView(application: Application): View {
  return {
    heading: {
      title: 'Your application',
      ...placeOf(application),
      intro: (
        <p>
          {nameOf(application)}:{' '}
          <StatusWord status={application.status} winners={application.round.namesWinners} />.
        </p>
      ),
    },
    body: (
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {hasGrant(application) && <GrantLink applicationId={application.id} />}
        <ReadOutcome application={application} quiet={hasGrant(application)} />
        {application.submittedAt !== null && (
          <Link to={sentPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
            See your application
          </Link>
        )}
        <MessagesLink applicationId={application.id} />
        {applicationsLink}
      </div>
    ),
  };
}
