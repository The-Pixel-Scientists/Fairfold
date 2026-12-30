// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  EmptyState,
  Link,
  PageHeader,
  Stats,
  Tag,
  useCan,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  FilterSelect,
  LinkButton,
  PagedTable,
  anId,
  count,
  money,
  oneOf,
  useFilters,
  usePaged,
} from '@pixel-scientists/ui/tool';

import { claimStatuses, formatDay, formatInstantDay } from '../contracts/index.ts';
import type { ClaimSummary } from '../contracts/index.ts';
import { pageOfClaims } from './loaders.ts';
import { Gate } from './Page.tsx';
import { claimPath, CLAIMS_PATH, NEW_CLAIM_PATH } from './paths.ts';
import { nameOf } from './PersonName.tsx';
import { SectionNav } from './SectionNav.tsx';
import { claimWords } from './words.ts';

const known = { status: oneOf(claimStatuses), volunteer: anId };

const columnsIn = (timeZone: string): readonly Column<ClaimSummary>[] => [
  {
    key: 'person',
    header: 'Volunteer',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
        <Link to={claimPath(row.id)}>{nameOf(row.person)}</Link>
      </span>
    ),
  },
  {
    key: 'claimed',
    header: 'Claimed on',
    cell: (row) => formatInstantDay(row.claimedAt, timeZone),
  },
  { key: 'items', header: 'Items', align: 'end', cell: (row) => count(row.items) },
  {
    key: 'total',
    header: 'Total',
    align: 'end',
    cell: (row) => money(row.totalMinor, row.currency),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => (
      <span className="flex flex-col gap-1">
        <span>
          <Tag tone={claimWords[row.status].tone}>{claimWords[row.status].label}</Tag>
        </span>
        {row.paidOn !== null && (
          <span className="text-sm text-muted">{`on ${formatDay(row.paidOn)}`}</span>
        )}
      </span>
    ),
  },
];

function List() {
  const timeZone = useTenantTimeZone();
  const [filters, change] = useFilters(known);
  const paged = usePaged(pageOfClaims, JSON.stringify(filters));
  const counts = paged.first?.counts;
  return (
    <div className="flex flex-col gap-4">
      {counts !== undefined && (
        <Stats
          label="Claims waiting for someone"
          items={[
            {
              label: 'To check',
              value: <Link to={`${CLAIMS_PATH}?status=claimed`}>{count(counts.claimed)}</Link>,
            },
            {
              label: 'Waiting for approval',
              value: <Link to={`${CLAIMS_PATH}?status=asked`}>{count(counts.asked)}</Link>,
            },
            {
              label: 'To pay',
              value: <Link to={`${CLAIMS_PATH}?status=approved`}>{count(counts.approved)}</Link>,
            },
          ]}
        />
      )}
      <div className="flex flex-wrap items-end gap-4">
        <FilterSelect
          label="Status"
          all="Every status"
          value={filters.status}
          options={claimStatuses.map((status) => ({
            value: status,
            label: claimWords[status].label,
          }))}
          onChange={(status) => {
            change({ status });
          }}
        />
        {filters.volunteer !== undefined && (
          <Button
            onClick={() => {
              change({ volunteer: '' });
            }}
          >
            Show everyone’s claims
          </Button>
        )}
      </div>
      <PagedTable
        paged={paged}
        label="Loading expenses"
        caption="Expense claims, newest first"
        columns={columnsIn(timeZone)}
        rowKey={(row) => row.id}
        empty={
          Object.keys(filters).length > 0 ? (
            <p className="text-body text-muted">No claim matches.</p>
          ) : (
            <EmptyState title="No expense claims yet">
              <p>Volunteers claim on the portal, or you can make a claim for someone.</p>
            </EmptyState>
          )
        }
      />
    </div>
  );
}

export default function ClaimsPage() {
  const check = useCan('volunteers.expenses.check');
  return (
    <Gate permission="volunteers.records.read" title="Expenses">
      <PageHeader
        title="Expenses"
        description="What volunteering cost people. One member checks a claim, another approves it, then you record the day you paid it. Fairfold pays nobody."
        actions={check && <LinkButton to={NEW_CLAIM_PATH}>Claim for a volunteer</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <List />
    </Gate>
  );
}
