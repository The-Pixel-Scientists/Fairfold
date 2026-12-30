// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What grant-making adds to a person's record in CRM (issue 177): the
// applications they made as the applicant, latest first, with their figures
// at a glance. The console app puts it on the record; it shows nothing when
// the person made none or they cannot be read.

import { DataTable, Link, Panel, Stats, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';

import type { SubmissionPage, SubmissionSummary } from '../../contracts/index.ts';
import { useOutcomeWord } from '../wording.ts';
import { loadSubmissionPage } from './loaders.ts';
import { SUBMISSIONS_PATH, submissionPath } from './paths.ts';
import { formatDay, nextStep, StatusTag } from './words.tsx';

export interface PersonApplicationsProps {
  personId: string;
}

/** The most applications the record lists; the rest are a click away. */
const SHOWN = 10;

const count = (value: number) => formatNumber(value);

/** The submissions list filtered to one applicant. */
export const personSubmissionsPath = (personId: string) =>
  `${SUBMISSIONS_PATH}?applicantPersonId=${encodeURIComponent(personId)}`;

const loadApplicationsOf = (personId: string): Promise<SubmissionPage | null> =>
  loadSubmissionPage({ applicantPersonId: personId }).catch(() => null);

/** The figures for a person's applications, from the latest page of them. */
export function applicantFigures(page: SubmissionPage) {
  const outcomes = page.submissions.flatMap(({ decision }) =>
    decision === undefined || decision === null ? [] : [decision.outcome],
  );
  const funded = outcomes.filter((outcome) => outcome === 'accepted').length;
  const organisations = new Set(page.submissions.map((row) => row.organisation.id)).size;
  return { decided: outcomes.length, funded, organisations };
}

/** A person's applications as the applicant, latest first, with their figures at a glance. */
export function PersonApplicationsPanel({ personId }: PersonApplicationsProps) {
  const { state } = useLoad(loadApplicationsOf, personId);
  const outcomeWord = useOutcomeWord();
  const page = state.status === 'ready' ? state.value : null;
  if (page === null || page.total === 0) return null;
  const { decided, funded, organisations } = applicantFigures(page);
  const latest = page.submissions.length < page.total ? ' of the latest 50' : '';
  const columns: readonly Column<SubmissionSummary>[] = [
    {
      key: 'application',
      header: 'Application',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-40 max-w-72 wrap-anywhere whitespace-normal">
          <Link to={submissionPath(row.id)}>{row.programme.title}</Link>
          <span className="block text-sm text-muted">{row.round.title}</span>
        </span>
      ),
    },
    {
      key: 'organisation',
      header: 'For',
      cell: (row) => (
        <span className="block max-w-72 min-w-32 wrap-anywhere whitespace-normal">
          {row.organisation.name}
        </span>
      ),
    },
    {
      key: 'submitted',
      header: 'Submitted',
      cell: (row) => <span className="whitespace-nowrap">{formatDay(row.submittedAt)}</span>,
    },
    {
      key: 'status',
      header: 'Where it stands',
      cell: (row) => (
        <span className="flex flex-col items-start gap-1">
          <StatusTag status={row.status} decision={row.decision} />
          <span className="max-w-56 min-w-32 text-sm wrap-anywhere whitespace-normal text-muted">
            {nextStep(row, outcomeWord)}
          </span>
        </span>
      ),
    },
  ];
  return (
    <Panel
      title="Applications made"
      actions={
        <Link to={personSubmissionsPath(personId)}>
          {page.total > SHOWN ? `See all ${count(page.total)}` : 'Open in submissions'}
        </Link>
      }
    >
      <div className="flex flex-col gap-4">
        <Stats
          label="Applications at a glance"
          items={[
            {
              label: 'Applications',
              value: count(page.total),
              detail: `For ${count(organisations)} ${organisations === 1 ? 'organisation' : 'organisations'}${latest}`,
            },
            decided === 0
              ? { label: 'Funded', value: '0', detail: 'None decided yet' }
              : {
                  label: 'Funded',
                  value: count(funded),
                  detail: `${String(Math.round((funded / decided) * 100))}% of ${count(decided)} decided${latest}`,
                },
          ]}
        />
        <DataTable
          caption="Applications this person made"
          captionHidden
          columns={columns}
          rows={page.submissions.slice(0, SHOWN)}
          rowKey={(row) => row.id}
        />
      </div>
    </Panel>
  );
}
