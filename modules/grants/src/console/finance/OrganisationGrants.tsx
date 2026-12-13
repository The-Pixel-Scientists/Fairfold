// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What grant-making adds to an organisation's record in CRM (issue 177): its
// funding at a glance under the record's heading, and its grants in a panel,
// newest decision first, each linking to the grant's own page. The console
// app puts both on the record; each shows nothing when the organisation has
// no grants or they cannot be read.

import { DataTable, Link, Panel, Stats, Tag, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { grantStatuses } from '../../contracts/index.ts';
import type { GrantRegister, GrantRow } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { pounds } from './drafts.ts';
import { loadGrants, statusTones } from './grants.ts';
import { GRANTS_PATH, grantPath } from './paths.ts';

export interface OrganisationGrantsProps {
  organisationId: string;
}

const reading = new Map<string, Promise<GrantRegister | null>>();

/**
 * One organisation's grants, or null when they cannot be read. The summary
 * and the panel mount together, so they share one read while it is under way.
 */
function loadGrantsOf(organisationId: string): Promise<GrantRegister | null> {
  const underWay = reading.get(organisationId);
  if (underWay !== undefined) return underWay;
  const read = loadGrants({ organisation: organisationId, sort: 'decided' })
    .catch(() => null)
    .finally(() => {
      reading.delete(organisationId);
    });
  reading.set(organisationId, read);
  return read;
}

const count = (value: number) => value.toLocaleString('en-GB');

const share = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100));

/** The register filtered to one organisation. */
export const organisationGrantsPath = (organisationId: string) =>
  `${GRANTS_PATH}?organisation=${encodeURIComponent(organisationId)}`;

/** Headline figures for an organisation's funding, for the top of its record. */
export function OrganisationFunding({ organisationId }: OrganisationGrantsProps) {
  const { state } = useLoad(loadGrantsOf, organisationId);
  if (state.status !== 'ready' || state.value === null || state.value.totals.grants === 0) {
    return null;
  }
  const { totals } = state.value;
  return (
    <Stats
      label="Funding at a glance"
      items={[
        {
          label: 'Grants',
          value: count(totals.grants),
          detail: `${count(totals.live)} live`,
        },
        { label: 'Awarded', value: pounds(totals.awardedMinor) },
        {
          label: 'Paid',
          value: pounds(totals.paidMinor),
          detail: `${String(share(totals.paidMinor, totals.awardedMinor))}% of the awards`,
        },
        {
          label: 'Still to pay',
          value: pounds(totals.remainingMinor),
          detail: `${pounds(totals.dueSoonMinor)} due in the next 90 days`,
        },
        {
          label: 'Late reports',
          value: count(totals.reportsLate),
          detail:
            totals.reportsLate === 0 ? 'Every report is on time' : 'Chase them from the grant',
        },
      ]}
    />
  );
}

const columns: readonly Column<GrantRow>[] = [
  {
    key: 'grant',
    header: 'Grant',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-40 max-w-72 whitespace-normal">
        <Link to={grantPath(row.id)}>{row.programme.title}</Link>
        <span className="block text-sm text-muted">
          {row.round.title}, decided {formatDate(row.decidedAt.slice(0, 10))}
        </span>
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => <Tag tone={statusTones[row.status]}>{grantStatuses[row.status]}</Tag>,
  },
  { key: 'award', header: 'Awarded', align: 'end', cell: (row) => pounds(row.awardMinor) },
  { key: 'paid', header: 'Paid', align: 'end', cell: (row) => pounds(row.paidMinor) },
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
  {
    key: 'officer',
    header: 'Grants officer',
    cell: (row) =>
      row.officer === null ? (
        <span className="text-muted">Nobody yet</span>
      ) : (
        (row.officer.name ?? 'Unnamed member')
      ),
  },
];

/** An organisation's grants, newest decision first, for a panel on its record. */
export function OrganisationGrantsPanel({ organisationId }: OrganisationGrantsProps) {
  const { state } = useLoad(loadGrantsOf, organisationId);
  if (state.status !== 'ready' || state.value === null || state.value.totals.grants === 0) {
    return null;
  }
  const register = state.value;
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
        columns={columns}
        rows={register.grants}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}
