// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { loadChoices } from './loaders.ts';
import { Gate } from './Page.tsx';
import { RECRUITMENT_PATH, VACANCIES_PATH } from './paths.ts';
import { VacancyForm } from './VacancyForm.tsx';

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) => <VacancyForm choices={choices} />}
    </WhenLoaded>
  );
}

export default function NewVacancyPage() {
  return (
    <Gate permission="people.vacancies.manage" title="Make a vacancy">
      <PageHeader
        title="Make a vacancy"
        description="It is saved as a draft that only staff see. Next you say what you are looking for and who chooses."
        breadcrumbs={[
          { label: 'Recruitment', to: RECRUITMENT_PATH },
          { label: 'Vacancies', to: VACANCIES_PATH },
          { label: 'Make a vacancy' },
        ]}
      />
      <Body />
    </Gate>
  );
}
