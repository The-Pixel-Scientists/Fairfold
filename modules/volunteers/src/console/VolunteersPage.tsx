// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  EmptyState,
  FormField,
  Input,
  Link,
  PageHeader,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { formatDay, volunteerStates, wholeHours } from '../contracts/index.ts';
import type { RoleSummary, VolunteerSummary } from '../contracts/index.ts';
import { anId, FilterSelect, oneOf, useFilters } from './filters.tsx';
import { loadRoles, pageOfVolunteers } from './loaders.ts';
import { usePaged } from './paged.ts';
import { PagedTable } from './PagedTable.tsx';
import { Gate, LinkButton, None } from './Page.tsx';
import { NEW_VOLUNTEER_PATH, rolePath } from './paths.ts';
import { VolunteerLink } from './PersonName.tsx';
import { SectionNav } from './SectionNav.tsx';
import { count, stageTones, volunteerStateWords } from './words.ts';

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
            <li key={role.id} className="flex flex-wrap items-center gap-2 whitespace-normal">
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
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const paged = usePaged(
    pageOfVolunteers,
    JSON.stringify({ ...filters, ...(search === '' ? {} : { search }) }),
  );
  const narrowed = search !== '' || Object.keys(filters).length > 0;
  return (
    <div className="flex flex-col gap-4">
      <form
        role="search"
        aria-label="Volunteers"
        className="flex flex-wrap items-end gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(typed.trim());
        }}
      >
        <FormField id="volunteer-name" label="Name or email" className="min-w-56">
          <Input
            type="search"
            autoComplete="off"
            maxLength={200}
            value={typed}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
              if (event.currentTarget.value === '') setSearch('');
            }}
          />
        </FormField>
        <Button type="submit">Search</Button>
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
      </form>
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
                  <LinkButton to={NEW_VOLUNTEER_PATH} variant="primary">
                    Add a volunteer
                  </LinkButton>
                )
              }
            >
              <p>
                People who apply on the portal appear here. Add anyone who already volunteers from
                your shared record.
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
        actions={manage && <LinkButton to={NEW_VOLUNTEER_PATH}>Add a volunteer</LinkButton>}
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
