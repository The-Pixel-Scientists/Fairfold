// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  EmptyState,
  Link,
  PageHeader,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  FilterSelect,
  LinkButton,
  None,
  PagedTable,
  anId,
  count,
  oneOf,
  useFilters,
  usePaged,
  SearchForm,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { formatDay, volunteerStates, wholeHours } from '../contracts/index.ts';
import type { RoleSummary, VolunteerSummary } from '../contracts/index.ts';
import { loadRoles, pageOfVolunteers } from './loaders.ts';
import { Gate } from './Page.tsx';
import { IMPORT_VOLUNTEERS_PATH, NEW_VOLUNTEER_PATH, rolePath } from './paths.ts';
import { VolunteerLink } from './PersonName.tsx';
import { SectionNav } from './SectionNav.tsx';
import { stageTones, volunteerStateWords } from './words.ts';

const known = { state: oneOf(volunteerStates), role: anId };

const columns: readonly Column<VolunteerSummary>[] = [
  {
    key: 'person',
    header: 'Volunteer',
    rowHeader: true,
    cell: (row) => <VolunteerLink volunteerId={row.id} person={row.person} />,
  },
  {
    key: 'roles',
    header: 'Roles now',
    cell: (row) =>
      row.leftOn !== null ? (
        <Tag tone="neutral">{`Left ${formatDay(row.leftOn)}`}</Tag>
      ) : row.roles.length === 0 ? (
        <None words="None" />
      ) : (
        <ul className="flex flex-col gap-1">
          {row.roles.map((role) => (
            <li
              key={role.id}
              className="flex flex-wrap items-center gap-2 min-w-32 wrap-anywhere whitespace-normal"
            >
              <Link to={rolePath(role.id)}>{role.title}</Link>
              <Tag tone={stageTones[role.stage.kind]}>{role.stage.name}</Tag>
            </li>
          ))}
        </ul>
      ),
  },
  { key: 'since', header: 'Since', cell: (row) => formatDay(row.sinceOn) },
  {
    key: 'hours',
    header: 'Last 12 months',
    align: 'end',
    cell: (row) => wholeHours(row.minutesLastYear),
  },
  {
    key: 'missing',
    header: 'Checks to see to',
    align: 'end',
    cell: (row) =>
      row.missing === 0 ? <None words="None" /> : <Tag tone="warning">{count(row.missing)}</Tag>,
  },
];

function List({ roles }: { roles: readonly RoleSummary[] }) {
  const manage = useCan('volunteers.records.manage');
  const [filters, change] = useFilters(known);
  const [search, setSearch] = useState('');
  const paged = usePaged(
    pageOfVolunteers,
    JSON.stringify({ ...filters, ...(search === '' ? {} : { search }) }),
  );
  const narrowed = search !== '' || Object.keys(filters).length > 0;
  return (
    <div className="flex flex-col gap-4">
      <SearchForm
        filters={filters}
        onFilters={change}
        what="Volunteers"
        label="Name or email"
        onSearch={setSearch}
      >
        <FilterSelect
          label="Doing now"
          all="Everyone"
          value={filters.state}
          options={volunteerStates.map((state) => ({
            value: state,
            label: volunteerStateWords[state],
          }))}
          onChange={(state) => {
            change({ state });
          }}
        />
        <FilterSelect
          label="Role"
          all="Every role"
          value={filters.role}
          options={roles.map(({ id, title }) => ({ value: id, label: title }))}
          onChange={(role) => {
            change({ role });
          }}
        />
      </SearchForm>
      <PagedTable
        paged={paged}
        label="Loading volunteers"
        caption="Volunteers, newest first"
        columns={columns}
        rowKey={(row) => row.id}
        empty={
          narrowed ? (
            <p className="text-body text-muted">No one matches. Try fewer filters.</p>
          ) : (
            <EmptyState
              title="No volunteers yet"
              action={
                manage && (
                  <span className="flex flex-wrap gap-3">
                    <LinkButton to={IMPORT_VOLUNTEERS_PATH} variant="primary">
                      Bring in volunteers
                    </LinkButton>
                    <LinkButton to={NEW_VOLUNTEER_PATH}>Add a volunteer</LinkButton>
                  </span>
                )
              }
            >
              <p>
                People who apply on the portal appear here. Bring in the people who volunteer
                already from a spreadsheet, or add them one at a time.
              </p>
            </EmptyState>
          )
        }
      />
    </div>
  );
}

export default function VolunteersPage() {
  const manage = useCan('volunteers.records.manage');
  return (
    <Gate permission="volunteers.records.read" title="Volunteers">
      <PageHeader
        title="People who volunteer"
        description="Everyone who volunteers, has applied or once did, with where they stand."
        actions={
          manage && (
            <>
              <LinkButton to={IMPORT_VOLUNTEERS_PATH}>Bring in volunteers</LinkButton>
              <LinkButton to={NEW_VOLUNTEER_PATH}>Add a volunteer</LinkButton>
            </>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}

function Body() {
  const { state, retry } = useLoad(loadRoles);
  return (
    <WhenLoaded state={state} label="Loading volunteers" retry={retry}>
      {({ roles }) => <List roles={roles} />}
    </WhenLoaded>
  );
}
