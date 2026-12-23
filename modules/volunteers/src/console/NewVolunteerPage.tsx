// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  EmptyState,
  ErrorSummary,
  PageHeader,
  useCan,
  useLoad,
  useNavigate,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { addVolunteer } from '../contracts/index.ts';
import { ChoiceField, named, TextField, titled } from './fields.tsx';
import { loadChoices } from './loaders.ts';
import type { Choices } from './loaders.ts';
import { Gate, LinkButton } from './Page.tsx';
import { NEW_ROLE_PATH, PEOPLE_PATH, volunteerPath, VOLUNTEERS_PATH } from './paths.ts';
import { PersonField } from './PersonPicker.tsx';
import type { FoundPerson } from './PersonPicker.tsx';
import { chosen, naming, topField } from './problems.ts';

function Form({ choices }: { choices: Choices }) {
  const navigate = useNavigate();
  const today = todayIn(useTenantTimeZone());
  const roles = choices.roles.filter(({ status }) => status !== 'closed');
  const stages = choices.settings.stages.filter(({ kind }) => kind !== 'ended');
  const [person, setPerson] = useState<FoundPerson | null>(null);
  const [roleId, setRoleId] = useState('');
  const [stageId, setStageId] = useState(
    (stages.find(({ kind }) => kind === 'active') ?? stages[0])?.id ?? '',
  );
  const [sinceOn, setSinceOn] = useState(today);
  const form = useSubmit(
    ['personId', 'roleId', 'stageId', 'sinceOn'],
    naming(topField, async () => {
      const volunteer = await call(addVolunteer, {
        body: {
          personId: chosen(
            'personId',
            person?.id ?? '',
            'Choose a person from the search results.',
          ),
          roleId: chosen('roleId', roleId, 'Choose a role.'),
          stageId: chosen('stageId', stageId, 'Choose a stage.'),
          sinceOn,
        },
      });
      navigate(volunteerPath(volunteer.id));
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <PersonField person={person} onChange={setPerson} error={form.errorFor('personId')} />
      <ChoiceField
        form={form}
        id="roleId"
        label="Role"
        value={roleId}
        onChange={setRoleId}
        options={titled(roles)}
      />
      <ChoiceField
        form={form}
        id="stageId"
        label="Stage"
        hint="Where they stand now. Someone who already volunteers can go straight in."
        value={stageId}
        onChange={setStageId}
        options={named(stages)}
      />
      <TextField
        form={form}
        id="sinceOn"
        type="date"
        label="Volunteering since"
        max={today}
        value={sinceOn}
        onChange={setSinceOn}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Add volunteer
        </Button>
        <LinkButton to={PEOPLE_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Body() {
  const { state, retry } = useLoad(loadChoices);
  const roles = useCan('volunteers.roles.manage');
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) =>
        choices.roles.some(({ status }) => status !== 'closed') ? (
          <Form choices={choices} />
        ) : (
          <EmptyState
            title="Make a role first"
            action={roles && <LinkButton to={NEW_ROLE_PATH}>Make a role</LinkButton>}
          >
            <p>Everyone here volunteers in a role, so there needs to be one to add them to.</p>
          </EmptyState>
        )
      }
    </WhenLoaded>
  );
}

export default function NewVolunteerPage() {
  return (
    <Gate permission="volunteers.records.manage" title="Add a volunteer">
      <PageHeader
        title="Add a volunteer"
        description="Someone from your shared record. If they are not in it yet, add them in CRM first."
        breadcrumbs={[
          { label: 'Volunteers', to: VOLUNTEERS_PATH },
          { label: 'People', to: PEOPLE_PATH },
          { label: 'Add a volunteer' },
        ]}
      />
      <Body />
    </Gate>
  );
}
