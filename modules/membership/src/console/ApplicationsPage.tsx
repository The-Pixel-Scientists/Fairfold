// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  EmptyState,
  PageHeader,
  useCan,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  anId,
  FilterSelect,
  LinkButton,
  named,
  oneOf,
  PagedTable,
  SearchForm,
  useFilters,
  usePaged,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { applicationStatuses } from '../contracts/index.ts';
import type { MemberChoices } from '../contracts/index.ts';
import { loadChoices, pageOfApplications } from './loaders.ts';
import { Gate } from './Page.tsx';
import { NEW_MEMBER_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { applicationColumns } from './tables.tsx';
import { applicationWords } from './words.ts';

const known = { status: oneOf(['open', ...applicationStatuses]), grade: anId };

function List({ choices }: { choices: MemberChoices }) {
  const timeZone = useTenantTimeZone();
  const [filters, change] = useFilters(known);
  const [words, setWords] = useState('');
  const paged = usePaged(
    pageOfApplications,
    JSON.stringify({ ...filters, ...(words === '' ? {} : { words }) }),
  );
  return (
    <div className="flex flex-col gap-4">
      <SearchForm
        filters={filters}
        onFilters={change}
        what="Applications"
        label="Name"
        onSearch={setWords}
      >
        <FilterSelect
          label="Where it stands"
          all="Every application"
          value={filters.status}
          options={[
            { value: 'open', label: 'Not answered yet' },
            ...applicationStatuses.map((value) => ({
              value,
              label: applicationWords[value].label,
            })),
          ]}
          onChange={(status) => {
            change({ status });
          }}
        />
        <FilterSelect
          label="Grade"
          all="Every grade"
          value={filters.grade}
          options={named(choices.grades)}
          onChange={(grade) => {
            change({ grade });
          }}
        />
      </SearchForm>
      <PagedTable
        paged={paged}
        label="Loading applications"
        caption="Applications for membership"
        columns={applicationColumns(timeZone)}
        rowKey={(row) => row.id}
        empty={
          words !== '' || Object.keys(filters).length > 0 ? (
            <p className="text-body text-muted">No application matches. Try fewer filters.</p>
          ) : (
            <EmptyState title="No applications yet">
              <p>
                People apply on the portal for any grade you have opened in Settings. You can also
                add an application that arrived another way.
              </p>
            </EmptyState>
          )
        }
      />
    </div>
  );
}

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading applications" retry={retry}>
      {(choices) => <List choices={choices} />}
    </WhenLoaded>
  );
}

export default function ApplicationsPage() {
  const manage = useCan('membership.records.manage');
  return (
    <Gate permission="membership.records.read" title="Applications">
      <PageHeader
        title="Applications"
        description="Who has asked to join, or to move to another grade."
        actions={manage && <LinkButton to={NEW_MEMBER_PATH}>Add an application</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
