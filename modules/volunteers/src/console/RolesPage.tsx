// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Tag,
  useCan,
  useListView,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { LinkButton, None, count } from '@pixel-scientists/ui/tool';

import { formatDay, roleStatuses } from '../contracts/index.ts';
import type { RoleSummary } from '../contracts/index.ts';
import { loadRoles } from './loaders.ts';
import { Gate } from './Page.tsx';
import { APPLICATIONS_PATH, NEW_ROLE_PATH, PEOPLE_PATH, rolePath } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { roleStatusWords } from './words.ts';

const columns: readonly Column<RoleSummary>[] = [
  {
    key: 'title',
    header: 'Role',
    rowHeader: true,
    sortable: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-80 wrap-anywhere whitespace-normal">
        <Link to={rolePath(row.id)}>{row.title}</Link>
        {row.place !== '' && <span className="block text-sm text-muted">{row.place}</span>}
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    sortable: true,
    cell: (row) => (
      <Tag tone={roleStatusWords[row.status].tone}>{roleStatusWords[row.status].label}</Tag>
    ),
  },
  {
    key: 'active',
    header: 'Active',
    align: 'end',
    sortable: true,
    cell: (row) => (
      <Link to={`${PEOPLE_PATH}?role=${row.id}&state=active`}>
        {row.places === null
          ? count(row.active)
          : `${count(row.active)} of ${count(row.places)} places`}
      </Link>
    ),
  },
  {
    key: 'applying',
    header: 'Applying',
    align: 'end',
    sortable: true,
    cell: (row) => (
      <Link to={`${APPLICATIONS_PATH}?role=${row.id}`}>
        {count(row.applying)}
        <span className="sr-only">{` applying for ${row.title}`}</span>
      </Link>
    ),
  },
  {
    key: 'closes',
    header: 'Closes',
    sortable: true,
    cell: (row) => (row.closesOn === null ? <None words="No date" /> : formatDay(row.closesOn)),
  },
  {
    key: 'lead',
    header: 'Looked after by',
    cell: (row) => row.lead?.name ?? <None words="No one yet" />,
  },
];

function List({ roles }: { roles: readonly RoleSummary[] }) {
  const view = useListView({
    list: 'volunteer_roles',
    noun: { one: 'role', other: 'roles' },
    rows: roles,
    search: { label: 'Role or place', text: (row) => `${row.title} ${row.place}` },
    filters: [
      {
        key: 'status',
        label: 'Status',
        all: 'Every status',
        options: roleStatuses.map((status) => ({
          value: status,
          label: roleStatusWords[status].label,
        })),
        matches: (row, value) => row.status === value,
      },
    ],
    sorts: {
      title: (row) => row.title.toLowerCase(),
      status: (row) => ['open', 'draft', 'closed'].indexOf(row.status),
      active: (row) => row.active,
      applying: (row) => row.applying,
      closes: (row) => row.closesOn ?? '9999',
    },
    csv: [
      { header: 'Role', value: (row) => row.title },
      { header: 'Status', value: (row) => roleStatusWords[row.status].label },
      { header: 'Place', value: (row) => row.place },
      { header: 'Active', value: (row) => row.active },
      { header: 'Places', value: (row) => row.places ?? '' },
      { header: 'Applying', value: (row) => row.applying },
      { header: 'Closes on', value: (row) => row.closesOn ?? '' },
      { header: 'Looked after by', value: (row) => row.lead?.name ?? '' },
    ],
  });
  return (
    <div className="flex flex-col gap-4">
      {view.toolbar}
      <DataTable
        caption="Volunteering roles"
        captionHidden
        columns={columns}
        rows={view.rows}
        rowKey={(row) => row.id}
        {...(view.sort === undefined ? {} : { sort: view.sort })}
        onSortChange={view.onSortChange}
        empty={<p className="text-body text-muted">No role matches.</p>}
      />
      {view.pager}
    </div>
  );
}

function Body() {
  const manage = useCan('volunteers.roles.manage');
  const { state, retry } = useLoad(loadRoles);
  return (
    <WhenLoaded state={state} label="Loading roles" retry={retry}>
      {({ roles, truncated }) =>
        roles.length === 0 ? (
          <EmptyState
            title="No roles yet"
            action={
              manage && (
                <LinkButton to={NEW_ROLE_PATH} variant="primary">
                  Make a role
                </LinkButton>
              )
            }
          >
            <p>
              A role says what someone will do, where and for how long. Open one and it appears on
              the portal for people to apply.
            </p>
          </EmptyState>
        ) : (
          <>
            {truncated === true && (
              <Notice tone="warning" title="Not every role is listed">
                There are more than {count(roles.length)} roles. The list and its download hold the
                first {count(roles.length)} by title.
              </Notice>
            )}
            <List roles={roles} />
          </>
        )
      }
    </WhenLoaded>
  );
}

export default function RolesPage() {
  const manage = useCan('volunteers.roles.manage');
  return (
    <Gate permission="volunteers.records.read" title="Roles">
      <PageHeader
        title="Roles"
        description="What people can volunteer to do. Open roles are on the portal for anyone to read."
        actions={manage && <LinkButton to={NEW_ROLE_PATH}>Make a role</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
