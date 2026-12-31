// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What grant-making adds to an organisation's record in CRM (issue 177): its
// funding at a glance under the record's heading, then its grants, newest
// decision first, and its applications, latest first, each linking to its
// own page. The console app puts these on the record; each shows nothing when
// the organisation has none or they cannot be read.

import { DataTable, Link, Panel, Stats, Tag, useLoad, useTenantDay } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useMemo } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { grantStatuses } from '../../contracts/index.ts';
import type {
  GrantRegister,
  GrantRow,
  Outcome,
  SubmissionPage,
  SubmissionSummary,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { loadSubmissionPage } from '../submissions/loaders.ts';
import { SUBMISSIONS_PATH, submissionPath } from '../submissions/paths.ts';
import { formatDay, nextStep, StatusTag } from '../submissions/words.tsx';
import { useCaseOfficerWord, useOutcomeWord } from '../wording.ts';
import { pounds } from './drafts.ts';
import { figureNotes, loadGrants, statusTones } from './grants.ts';
import { GRANTS_PATH, grantPath } from './paths.ts';

export interface OrganisationGrantsProps {
  organisationId: string;
}

/** What an organisation's record shows of grant-making; a part is null when it cannot be read. */
interface Funding {
  register: GrantRegister | null;
  applications: SubmissionPage | null;
}

const reading = new Map<string, Promise<Funding>>();

/**
 * One organisation's grants and applications. The summary and the panels
 * mount together, so they share one read while it is under way.
 */
function loadFundingOf(organisationId: string): Promise<Funding> {
  const underWay = reading.get(organisationId);
  if (underWay !== undefined) return underWay;
  const read = Promise.all([
    loadGrants({ organisation: organisationId, sort: 'decided' }).catch(() => null),
    loadSubmissionPage({ organisationId }).catch(() => null),
  ])
    .then(([register, applications]) => ({ register, applications }))
    .finally(() => {
      reading.delete(organisationId);
    });
  reading.set(organisationId, read);
  return read;
}

/** Decisions among the applications shown: how many, and how many were funded. */
function decisionsIn(page: SubmissionPage): { decided: number; funded: number } {
  const outcomes = page.submissions.flatMap(({ decision }) =>
    decision === undefined || decision === null ? [] : [decision.outcome],
  );
  return {
    decided: outcomes.length,
    funded: outcomes.filter((outcome: Outcome) => outcome === 'accepted').length,
  };
}

const count = (value: number) => formatNumber(value);

const share = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100));

/** The register filtered to one organisation. */
export const organisationGrantsPath = (organisationId: string) =>
  `${GRANTS_PATH}?organisation=${encodeURIComponent(organisationId)}`;

/** The submissions list filtered to one organisation. */
export const organisationSubmissionsPath = (organisationId: string) =>
  `${SUBMISSIONS_PATH}?organisationId=${encodeURIComponent(organisationId)}`;

/** Headline figures for an organisation's applications and funding, for the top of its record. */
export function OrganisationFunding({ organisationId }: OrganisationGrantsProps) {
  const { state } = useLoad(loadFundingOf, organisationId);
  if (state.status !== 'ready') return null;
  const { register, applications } = state.value;
  const totals = register?.totals;
  const applied = applications?.total ?? 0;
  if (applied === 0 && (totals === undefined || totals.grants === 0)) return null;
  const items = [];
  const currency = register?.currency ?? 'GBP';
  if (applications !== null && applied > 0) {
    // One tile for applications, so the record's figures sit on one row.
    const { decided, funded } = decisionsIn(applications);
    const latest = applications.submissions.length < applied ? ' of the latest 50' : '';
    const from = `${count(applied)} ${applied === 1 ? 'application' : 'applications'}`;
    items.push(
      decided === 0
        ? { label: 'Applications', value: count(applied), detail: 'None decided yet' }
        : {
            label: 'Success rate',
            value: `${String(share(funded, decided))}%`,
            detail: `${count(funded)} of ${count(decided)} decided${latest} funded, from ${from}`,
          },
    );
  }
  if (totals !== undefined && totals.grants > 0) {
    items.push(
      {
        label: 'Awarded',
        value: pounds(totals.awardedMinor, currency),
        detail: grantsWords(totals),
      },
      {
        label: 'Paid',
        value: pounds(totals.paidMinor, currency),
        detail: `${String(share(totals.paidMinor, totals.awardedMinor))}% of the awards`,
      },
      {
        label: 'Still to pay',
        value: pounds(totals.remainingMinor, currency),
        detail: `${pounds(totals.dueSoonMinor, currency)} due in the next 90 days`,
      },
      {
        label: 'Late reports',
        value: count(totals.reportsLate),
        detail: totals.reportsLate === 0 ? 'Every report is on time' : 'Chase them from the grant',
      },
    );
  }
  const notes = totals === undefined ? null : figureNotes(totals, currency);
  return (
    <div className="flex flex-col gap-3">
      <Stats label="Funding at a glance" items={items} />
      {notes !== null && <p className="text-body text-muted">{notes}</p>}
    </div>
  );
}

const grantsWords = ({ grants, live }: GrantRegister['totals']) =>
  `${count(grants)} ${grants === 1 ? 'grant' : 'grants'}, ${count(live)} live`;

/** The day a moment fell on where the organisation is, not the day in UTC. */
function DayOf({ at }: { at: string }) {
  const tenantDay = useTenantDay();
  return <>{formatDate(tenantDay(at))}</>;
}

const columns: readonly Column<GrantRow>[] = [
  {
    key: 'grant',
    header: 'Grant',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-40 max-w-72 wrap-anywhere whitespace-normal">
        <Link to={grantPath(row.id)}>{row.programme.title}</Link>
        <span className="block text-sm text-muted">
          {row.round.title}, decided <DayOf at={row.decidedAt} />
        </span>
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => <Tag tone={statusTones[row.status]}>{grantStatuses[row.status]}</Tag>,
  },
  {
    key: 'award',
    header: 'Awarded',
    align: 'end',
    cell: (row) => pounds(row.awardMinor, row.currency),
  },
  { key: 'paid', header: 'Paid', align: 'end', cell: (row) => pounds(row.paidMinor, row.currency) },
  {
    key: 'report',
    header: 'Reports',
    cell: (row) =>
      row.reportsLate > 0 ? (
        <Tag tone="danger">{`${String(row.reportsLate)} late`}</Tag>
      ) : row.nextReport === null ? (
        <span className="text-muted">None open</span>
      ) : (
        <span className="whitespace-nowrap">Next {formatDate(row.nextReport.dueOn)}</span>
      ),
  },
];

/** The officer column, headed with the funder's own word for the role. */
function useColumns(): readonly Column<GrantRow>[] {
  const officer = useCaseOfficerWord();
  return useMemo(
    () => [
      ...columns,
      {
        key: 'officer',
        header: officer,
        cell: (row: GrantRow) =>
          row.officer === null ? (
            <span className="text-muted">Nobody yet</span>
          ) : (
            (row.officer.name ?? 'Unnamed member')
          ),
      },
    ],
    [officer],
  );
}

/** An organisation's grants, newest decision first, for a panel on its record. */
export function OrganisationGrantsPanel({ organisationId }: OrganisationGrantsProps) {
  const { state } = useLoad(loadFundingOf, organisationId);
  const shown = useColumns();
  const register = state.status === 'ready' ? state.value.register : null;
  if (register === null || register.totals.grants === 0) return null;
  const more = register.totals.grants - register.grants.length;
  return (
    <Panel
      title="Grants"
      actions={
        <Link to={organisationGrantsPath(organisationId)}>
          {more > 0 ? `See all ${count(register.totals.grants)}` : 'Open in the register'}
        </Link>
      }
    >
      <DataTable
        caption="Grants to this organisation"
        captionHidden
        columns={shown}
        rows={register.grants}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}

/** The most applications the record lists; the rest are a click away. */
const APPLICATIONS_SHOWN = 10;

/** An organisation's applications, latest first, for a panel on its record. */
export function OrganisationApplicationsPanel({ organisationId }: OrganisationGrantsProps) {
  const { state } = useLoad(loadFundingOf, organisationId);
  const outcomeWord = useOutcomeWord();
  const applications = state.status === 'ready' ? state.value.applications : null;
  if (applications === null || applications.total === 0) return null;
  const applicationColumns: readonly Column<SubmissionSummary>[] = [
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
      key: 'submitted',
      header: 'Submitted',
      cell: (row) => <span className="whitespace-nowrap">{formatDay(row.submittedAt)}</span>,
    },
    { key: 'stage', header: 'Stage', cell: (row) => row.stage.name },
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
      title="Applications"
      actions={
        <Link to={organisationSubmissionsPath(organisationId)}>
          {applications.total > APPLICATIONS_SHOWN
            ? `See all ${count(applications.total)}`
            : 'Open in submissions'}
        </Link>
      }
    >
      <DataTable
        caption="Applications from this organisation"
        captionHidden
        columns={applicationColumns}
        rows={applications.submissions.slice(0, APPLICATIONS_SHOWN)}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}
