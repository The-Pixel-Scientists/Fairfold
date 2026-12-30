// SPDX-License-Identifier: AGPL-3.0-or-later

import { EmptyState, PageHeader, useCan, useTenantTimeZone } from '@pixel-scientists/ui';
import {
  count,
  FilterSelect,
  LinkButton,
  oneOf,
  PagedTable,
  useFilters,
  usePaged,
  SearchForm,
} from '@pixel-scientists/ui/tool';

import { vacancyStatuses } from '../contracts/index.ts';
import type { VacancyPage } from '../contracts/index.ts';
import { pageOfVacancies } from './loaders.ts';
import { Gate } from './Page.tsx';
import { NEW_VACANCY_PATH } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { vacancyColumns } from './tables.tsx';
import { vacancyStatusWords } from './words.ts';

const known = {
  status: oneOf(['live', ...vacancyStatuses]),
  words: (value: string) => value.length <= 100,
};

const labelled = (label: string, n: number | undefined): string =>
  n === undefined ? label : `${label} (${count(n)})`;

function List() {
  const timeZone = useTenantTimeZone();
  const see = useCan('people.candidates.read');
  const write = useCan('people.vacancies.manage');
  const [filters, change] = useFilters(known);
  const paged = usePaged(pageOfVacancies, JSON.stringify(filters));
  const counts: Partial<VacancyPage['counts']> = paged.first?.counts ?? {};
  return (
    <div className="flex flex-col gap-4">
      <SearchForm
        filters={filters}
        onFilters={change}
        what="Vacancies"
        label="Job title or reference"
        initial={filters.words ?? ''}
        onSearch={(words) => {
          change({ words });
        }}
      >
        <FilterSelect
          label="Where it stands"
          all="Every vacancy"
          value={filters.status}
          options={[
            { value: 'live', label: labelled('Being filled', counts.live) },
            ...vacancyStatuses.map((status) => ({
              value: status,
              label: labelled(vacancyStatusWords[status].label, counts[status]),
            })),
          ]}
          onChange={(status) => {
            change({ status });
          }}
        />
      </SearchForm>
      <PagedTable
        paged={paged}
        label="Loading vacancies"
        caption="Vacancies, newest first"
        columns={vacancyColumns(timeZone, see)}
        rowKey={(row) => row.id}
        empty={
          Object.keys(filters).length > 0 ? (
            <p className="text-body text-muted">No vacancy matches. Try fewer filters.</p>
          ) : (
            <EmptyState
              title="No vacancies yet"
              action={
                write && (
                  <LinkButton to={NEW_VACANCY_PATH} variant="primary">
                    Make a vacancy
                  </LinkButton>
                )
              }
            >
              <p>
                Make one for each job you want to fill. Nobody outside sees it until you advertise
                it.
              </p>
            </EmptyState>
          )
        }
      />
    </div>
  );
}

export default function VacanciesPage() {
  const write = useCan('people.vacancies.manage');
  return (
    <Gate permission="people.vacancies.read" title="Vacancies">
      <PageHeader
        title="Vacancies"
        description="Every job, from first draft to filled."
        actions={write && <LinkButton to={NEW_VACANCY_PATH}>Make a vacancy</LinkButton>}
      >
        <SectionNav />
      </PageHeader>
      <List />
    </Gate>
  );
}
