// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Someone who applied another way, such as by post. They join the shared
// record first, so nobody's details are kept twice.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  EmptyState,
  ErrorSummary,
  PageHeader,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  anId,
  AreaField,
  ChoiceField,
  chosen,
  LinkButton,
  named,
  naming,
  PersonField,
  titled,
  topField,
  useFilters,
} from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { addCandidate, peopleMessages } from '../contracts/index.ts';
import type { Settings, VacancySummary } from '../contracts/index.ts';
import { loadCandidateFilters } from './loaders.ts';
import { Gate } from './Page.tsx';
import { candidatePath, CANDIDATES_PATH, RECRUITMENT_PATH, VACANCIES_PATH } from './paths.ts';

const known = { vacancy: anId };

function Form({
  settings,
  vacancies,
}: {
  settings: Settings;
  vacancies: readonly VacancySummary[];
}) {
  const navigate = useNavigate();
  const [filters] = useFilters(known);
  const [person, setPerson] = useState<FoundPerson | null>(null);
  const [vacancyId, setVacancyId] = useState(
    vacancies.some(({ id }) => id === filters.vacancy) ? (filters.vacancy ?? '') : '',
  );
  const [heardId, setHeardId] = useState('');
  const [message, setMessage] = useState('');
  const form = useSubmit(
    ['personId', 'vacancyId', 'heardId', 'message'],
    naming(topField, async () => {
      const candidate = await call(addCandidate, {
        body: {
          personId: chosen('personId', person?.id ?? '', peopleMessages.person),
          vacancyId: chosen('vacancyId', vacancyId, peopleMessages.vacancy),
          heardId: heardId === '' ? null : heardId,
          message,
        },
      });
      navigate(candidatePath(candidate.id));
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <PersonField person={person} onChange={setPerson} error={form.errorFor('personId')} />
      <ChoiceField
        form={form}
        id="vacancyId"
        label="Job"
        hint="Jobs that have been advertised and are still being shortlisted."
        value={vacancyId}
        onChange={setVacancyId}
        options={titled(vacancies)}
      />
      <ChoiceField
        form={form}
        id="heardId"
        label="Where they heard of it (optional)"
        none="Not said"
        value={heardId}
        onChange={setHeardId}
        options={named(settings.lists.filter(({ list }) => list === 'heard'))}
      />
      <AreaField
        form={form}
        id="message"
        label="What they wrote (optional)"
        hint="The panel reads this. Leave out their name and contact details if the panel is not to know who they are."
        rows={8}
        value={message}
        onChange={setMessage}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Add candidate
        </Button>
        <LinkButton to={CANDIDATES_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Body() {
  const { state, retry } = useLoad(loadCandidateFilters);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {({ settings, vacancies }) => {
        const taking = vacancies.filter(
          (vacancy) =>
            (vacancy.status === 'open' || vacancy.status === 'closed') &&
            vacancy.siftFinishedAt === null,
        );
        return taking.length === 0 ? (
          <EmptyState
            title="No job is taking candidates"
            action={<LinkButton to={VACANCIES_PATH}>See your vacancies</LinkButton>}
          >
            <p>Someone can be added to a job from when it is advertised until shortlisting ends.</p>
          </EmptyState>
        ) : (
          <Form settings={settings} vacancies={taking} />
        );
      }}
    </WhenLoaded>
  );
}

export default function NewCandidatePage() {
  return (
    <Gate permission="people.candidates.manage" title="Add a candidate">
      <PageHeader
        title="Add a candidate"
        description="Someone from your shared record who applied another way. If they are not in it yet, add them in CRM first."
        breadcrumbs={[
          { label: 'Recruitment', to: RECRUITMENT_PATH },
          { label: 'Candidates', to: CANDIDATES_PATH },
          { label: 'Add a candidate' },
        ]}
      />
      <Body />
    </Gate>
  );
}
