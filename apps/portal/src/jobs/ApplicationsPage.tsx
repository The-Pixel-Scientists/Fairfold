// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Someone's own job applications, newest first, with anything waiting for
// them said on each.

import { formatInstantDay, listMyApplications } from '@pixel-scientists/people/contracts';
import type { MyApplicationSummary } from '@pixel-scientists/people/contracts';
import { EmptyState, Link, buttonLook, useTenantTimeZone } from '@pixel-scientists/ui';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { standaloneLink } from '../links.ts';
import { Card, OwnScreen, Standing } from '../own/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { JOBS_PATH, jobApplicationPath } from '../paths.ts';
import { JobPageFrame } from './parts.tsx';

const readMine = () => callApi(listMyApplications, {});

const toDoWords: Readonly<Record<MyApplicationSummary['toDo'][number], string>> = {
  offer: 'You have an offer to answer.',
  interview: 'Choose a time for your interview.',
  documents: 'There are files to add.',
  referees: 'There are referees to name.',
};

function Application({ application }: { application: MyApplicationSummary }) {
  const timeZone = useTenantTimeZone();
  const waiting = application.toDo.length > 0;
  return (
    <Card>
      <div className="flex flex-col items-start gap-2">
        <h3 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {application.job}
        </h3>
        <Standing words={application.standing} />
        <p className="text-body text-muted">
          {`Applied ${formatInstantDay(application.appliedAt, timeZone)}`}
        </p>
        {application.toDo.map((what) => (
          <p key={what} className="text-body font-semibold text-ink">
            {toDoWords[what]}
          </p>
        ))}
      </div>
      <div>
        <Link
          to={jobApplicationPath(application.id)}
          {...buttonLook(waiting ? 'primary' : 'secondary', 'w-full sm:w-auto')}
        >
          See your application <span className="sr-only">for {application.job}</span>
        </Link>
      </div>
    </Card>
  );
}

function Applications({ applications }: { applications: readonly MyApplicationSummary[] }) {
  if (applications.length === 0) {
    return (
      <EmptyState
        title="You have not applied for a job yet"
        action={
          <Link to={JOBS_PATH} {...buttonLook('primary', 'w-full sm:w-auto')}>
            See the jobs open now
          </Link>
        }
      >
        <p>Once you apply, this page shows where each application stands.</p>
      </EmptyState>
    );
  }
  const groups = [
    { title: 'Open applications', shown: applications.filter(({ ended }) => !ended) },
    { title: 'Finished applications', shown: applications.filter(({ ended }) => ended) },
  ].filter(({ shown }) => shown.length > 0);
  return (
    <>
      {groups.map(({ title, shown }) => (
        <Block key={title} title={title}>
          <ul role="list" className="flex flex-col gap-4">
            {shown.map((application) => (
              <Application key={application.id} application={application} />
            ))}
          </ul>
        </Block>
      ))}
      <Link to={JOBS_PATH} className={standaloneLink}>
        See the jobs open now
      </Link>
    </>
  );
}

function Mine() {
  const { read, retry } = useRead(readMine);
  return (
    <JobPageFrame top title="Job applications" read={read} retry={retry}>
      {({ applications }) => <Applications applications={applications} />}
    </JobPageFrame>
  );
}

export default function ApplicationsPage() {
  return (
    <OwnScreen>
      <Mine />
    </OwnScreen>
  );
}
