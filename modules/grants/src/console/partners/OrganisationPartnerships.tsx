// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where an organisation or person is a partner on another's application or
// grant (#195), for their record in CRM. Nothing shows when there are none
// or they cannot be read.

import { DataTable, Link, Panel, Tag, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { Partnership, PartnershipsQuery } from '../../contracts/index.ts';
import { pounds } from '../finance/drafts.ts';
import { grantPath } from '../finance/paths.ts';
import { submissionPath } from '../submissions/paths.ts';
import { loadPartnerships, usePartnerRoleWord } from './words.ts';

const loadQuietly = (query: PartnershipsQuery) => loadPartnerships(query).catch(() => null);
const byOrganisation = (organisation: string) => loadQuietly({ organisation });
const byPerson = (person: string) => loadQuietly({ person });

const recordPath = (row: Partnership) =>
  row.submission.awardMinor === null
    ? submissionPath(row.submission.id)
    : grantPath(row.submission.id);

function PartnershipsTable({ rows }: { rows: readonly Partnership[] }) {
  const roleWord = usePartnerRoleWord();
  const columns: readonly Column<Partnership>[] = [
    {
      key: 'lead',
      header: 'Led by',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-32 max-w-64 wrap-anywhere whitespace-normal">
          <Link to={recordPath(row)}>{row.submission.lead.name || 'Unnamed organisation'}</Link>
          <span className="block text-sm text-muted">
            {row.submission.programme.title}, {row.submission.round.title}
          </span>
        </span>
      ),
    },
    { key: 'role', header: 'Role', cell: (row) => <Tag tone="info">{roleWord(row.role)}</Tag> },
    {
      key: 'award',
      header: 'Award',
      align: 'end',
      cell: (row) =>
        row.submission.awardMinor === null
          ? 'Not awarded'
          : row.submission.offerWithdrawn
            ? 'Offer withdrawn'
            : pounds(row.submission.awardMinor, row.currency),
    },
    {
      key: 'share',
      header: 'Their share',
      align: 'end',
      cell: (row) => (row.shareMinor === null ? 'Not set' : pounds(row.shareMinor, row.currency)),
    },
  ];
  return (
    <DataTable
      caption="Applications and grants this record is a partner on"
      captionHidden
      columns={columns}
      rows={rows}
      rowKey={(row) => row.partnerId}
    />
  );
}

function Partnerships({
  id,
  load,
}: {
  id: string;
  load: (id: string) => ReturnType<typeof loadQuietly>;
}) {
  const { state } = useLoad(load, id);
  if (state.status !== 'ready' || state.value === null) return null;
  const rows = state.value.partnerships;
  if (rows.length === 0) return null;
  return (
    <Panel title="Partner on">
      <PartnershipsTable rows={rows} />
    </Panel>
  );
}

/** The applications and grants an organisation is a partner on. */
export function OrganisationPartnershipsPanel({ organisationId }: { organisationId: string }) {
  return <Partnerships id={organisationId} load={byOrganisation} />;
}

/** The applications and grants a person is a partner or partner contact on. */
export function PersonPartnershipsPanel({ personId }: { personId: string }) {
  return <Partnerships id={personId} load={byPerson} />;
}
