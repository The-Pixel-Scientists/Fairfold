// SPDX-License-Identifier: AGPL-3.0-or-later
//
// People applying, longest at their stage first. The stages across the top
// are the organisation's own, each with how many are at it and a way to
// see only those. A member moves people on; nothing here does it for them.

import {
  cx,
  EmptyState,
  PageHeader,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';

import type { ApplicationPage, RoleSummary } from '../contracts/index.ts';
import { anId, FilterSelect, useFilters } from './filters.tsx';
import { loadRoles, pageOfApplications } from './loaders.ts';
import { usePaged } from './paged.ts';
import { PagedTable } from './PagedTable.tsx';
import { Gate, LinkButton } from './Page.tsx';
import { VOLUNTEER_ROLES_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { applicationColumns } from './tables.tsx';
import { count } from './words.ts';

const known = { role: anId, stage: anId };

function Stages({
  stages,
  chosen,
  onChoose,
}: {
  stages: ApplicationPage['stages'];
  chosen: string | undefined;
  onChoose: (stage: string) => void;
}) {
  return (
    <ul aria-label="Stages" className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
      {stages.map((stage) => {
        const on = chosen === stage.id;
        return (
          <li key={stage.id}>
            <button
              type="button"
              aria-pressed={on}
              onClick={() => {
                onChoose(on ? '' : stage.id);
              }}
              className={cx(
                'flex size-full flex-col items-start gap-1 rounded-lg border p-4 text-start',
                on
                  ? 'border-accent bg-sunken ring-1 ring-accent'
                  : 'border-divider bg-surface hover:border-edge',
              )}
            >
              <span className="text-sm font-medium text-muted">{stage.name}</span>
              <span className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
                {count(stage.people)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function List({ roles }: { roles: readonly RoleSummary[] }) {
  const timeZone = useTenantTimeZone();
  const [filters, change] = useFilters(known);
  const paged = usePaged(pageOfApplications, JSON.stringify(filters));
  const stages = paged.first?.stages ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex">
        <FilterSelect
          label="Role"
          all="Every role"
          value={filters.role}
          options={roles.map(({ id, title }) => ({ value: id, label: title }))}
          onChange={(role) => {
            change({ role });
          }}
        />
      </div>
      {stages.length > 0 && (
        <Stages
          stages={stages}
          chosen={filters.stage}
          onChoose={(stage) => {
            change({ stage });
          }}
        />
      )}
      <PagedTable
        paged={paged}
        label="Loading applications"
        caption="People applying to volunteer, longest at their stage first"
        columns={applicationColumns(timeZone)}
        rowKey={(row) => row.id}
        empty={
          Object.keys(filters).length > 0 ? (
            <p className="text-body text-muted">No one is applying here now.</p>
          ) : (
            <EmptyState
              title="No one is applying now"
              action={<LinkButton to={VOLUNTEER_ROLES_PATH}>See your roles</LinkButton>}
            >
              <p>
                Open a role and people can apply for it on the portal. They appear here at once.
              </p>
            </EmptyState>
          )
        }
      />
    </div>
  );
}

function Body() {
  const { state, retry } = useLoad(loadRoles);
  return (
    <WhenLoaded state={state} label="Loading applications" retry={retry}>
      {({ roles }) => <List roles={roles} />}
    </WhenLoaded>
  );
}

export default function ApplicationsPage() {
  return (
    <Gate permission="volunteers.records.read" title="Applications">
      <PageHeader
        title="Applications"
        description="People between first contact and starting, longest at their stage first. Open someone to read their answers and move them on."
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
