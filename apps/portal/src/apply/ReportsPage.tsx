// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The progress reports a grant owes the funder, each with its due date and
// where it stands. Each report is written on a page of its own once it
// opens, its round's due-soon days before it is due; one not yet open says
// when it will.

import { getApplication, listApplicantReports } from '@pixel-scientists/grants/contracts';
import type { ApplicantReport, Application } from '@pixel-scientists/grants/contracts';
import { Link, Tag, buttonClassName, useParams } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { grantPath, reportPath } from '../paths.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { reportDate, reportStanding } from './reportStanding.ts';
import { crumbs, loadingApplication, nameOf, noApplication } from './views.tsx';

interface Loaded {
  application: Application;
  reports: ApplicantReport[];
}

/** What the way to a report says: write it, change it, or read what was sent. */
function action(report: ApplicantReport): string | null {
  if (report.state === 'returned') return 'Change and send again';
  if (report.writable) return 'Write report';
  if (report.state === 'submitted' || report.state === 'accepted') return 'See what you sent';
  return null;
}

function ReportRow({ application, report }: { application: Application; report: ApplicantReport }) {
  const { words, tone } = reportStanding(report);
  const go = action(report);
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-lg font-semibold text-ink [overflow-wrap:anywhere]">{report.title}</h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink">
          <span>Due {reportDate(report.dueOn)}</span>
          <Tag tone={tone}>{words}</Tag>
        </p>
        {report.submittedAt !== null && (
          <p className="text-sm text-muted">Sent {reportDate(report.submittedAt)}</p>
        )}
      </div>
      {go !== null && (
        <Link
          to={reportPath(application.id, report.id)}
          className={buttonClassName(
            report.writable ? 'primary' : 'secondary',
            'w-full shrink-0 sm:w-auto',
          )}
        >
          {go}
          <span className="sr-only">: {report.title}</span>
        </Link>
      )}
    </li>
  );
}

function Reports({ application, reports }: Loaded) {
  return (
    <>
      {reports.length === 0 ? (
        <Block title="Progress reports">
          <p className="max-w-prose text-body text-ink">
            The funder has not asked for any progress reports on this grant.
          </p>
        </Block>
      ) : (
        <ul aria-label="Progress reports" className="flex flex-col divide-y divide-divider">
          {reports.map((report) => (
            <ReportRow key={report.id} application={application} report={report} />
          ))}
        </ul>
      )}
      <div>
        <Link
          to={grantPath(application.id)}
          className={buttonClassName('secondary', 'w-full sm:w-auto')}
        >
          Back to your grant
        </Link>
      </div>
    </>
  );
}

function view(loaded: Loaded): View {
  return {
    heading: {
      title: 'Progress reports',
      breadcrumbs: crumbs(loaded.application, 'Progress reports'),
      intro: (
        <p>
          The reports {loaded.application.organisation.name} owes the funder for its grant from{' '}
          {nameOf(loaded.application)}. Each opens for you to write before it is due, and we email
          you when it does.
        </p>
      ),
    },
    body: <Reports {...loaded} />,
  };
}

function ProgressReports() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, { reports }] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(listApplicantReports, { params }),
    ]);
    return { application, reports };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Progress reports' }}
      missing={noApplication}
      view={view}
    />
  );
}

/** The progress reports a grant owes: `/applications/:applicationId/progress-reports`. */
export default function ReportsPage() {
  return (
    <ApplyScreen>
      <ProgressReports />
    </ApplyScreen>
  );
}
