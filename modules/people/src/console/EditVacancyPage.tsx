// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { useParam } from '@pixel-scientists/ui/tool';

import { loadVacancyForm } from './loaders.ts';
import { Gate } from './Page.tsx';
import { RECRUITMENT_PATH, VACANCIES_PATH, vacancyPath } from './paths.ts';
import { VacancyForm } from './VacancyForm.tsx';

function Body() {
  const { state, retry } = useLoad(loadVacancyForm, useParam('vacancyId'));
  return (
    <WhenLoaded state={state} label="Loading the vacancy" retry={retry}>
      {({ vacancy, choices }) => (
        <>
          <PageHeader
            title={`Change ${vacancy.title}`}
            breadcrumbs={[
              { label: 'Recruitment', to: RECRUITMENT_PATH },
              { label: 'Vacancies', to: VACANCIES_PATH },
              { label: vacancy.title, to: vacancyPath(vacancy.id) },
              { label: 'Change' },
            ]}
          />
          <VacancyForm vacancy={vacancy} choices={choices} />
        </>
      )}
    </WhenLoaded>
  );
}

export default function EditVacancyPage() {
  return (
    <Gate permission="people.vacancies.manage" title="Change a vacancy">
      <Body />
    </Gate>
  );
}
