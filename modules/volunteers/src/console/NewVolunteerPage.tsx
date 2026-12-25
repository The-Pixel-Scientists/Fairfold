// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  ErrorSummary,
  PageHeader,
  useNavigate,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import {
  ChoiceField,
  LinkButton,
  PersonField,
  TextField,
  chosen,
  named,
  naming,
  titled,
  topField,
} from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { addVolunteer } from '../contracts/index.ts';
import type { Choices } from './loaders.ts';
import { Gate } from './Page.tsx';
import { PEOPLE_PATH, volunteerPath, VOLUNTEERS_PATH } from './paths.ts';
import { WithRoles } from './WithRoles.tsx';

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
      <WithRoles>{(choices) => <Form choices={choices} />}</WithRoles>
    </Gate>
  );
}
