// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  CheckboxGroup,
  ErrorSummary,
  useLeaveGuard,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  LinkButton,
  TextField,
  named,
  naming,
  refuseFields,
  topField,
  useOpened,
} from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { createVolunteerRole, updateVolunteerRole } from '../contracts/index.ts';
import type { Role, RoleChoices } from '../contracts/index.ts';
import { rolePath, VOLUNTEER_ROLES_PATH } from './paths.ts';

const FIELDS = [
  'title',
  'summary',
  'description',
  'place',
  'commitment',
  'places',
  'closesOn',
  'applicationFormId',
  'requirementIds',
  'leadId',
];

const draftOf = (role: Role | undefined) => ({
  title: role?.title ?? '',
  summary: role?.summary ?? '',
  description: role?.description ?? '',
  place: role?.place ?? '',
  commitment: role?.commitment ?? '',
  places: String(role?.places ?? ''),
  closesOn: role?.closesOn ?? '',
  applicationFormId: role?.applicationFormId ?? '',
  leadId: role?.lead?.id ?? '',
  requirementIds: role?.requirements.map(({ id }) => id) ?? [],
});

/** Makes a role as a draft or, given one, changes it, then opens its page. */
export function RoleForm({ role, choices }: { role?: Role; choices: RoleChoices }) {
  const navigate = useNavigate();
  const [initial] = useState(() => draftOf(role));
  const [draft, setDraft] = useState(initial);
  const [savedId, setSavedId] = useState<string | null>(null);
  useLeaveGuard(savedId === null && JSON.stringify(draft) !== JSON.stringify(initial));

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (savedId !== null) navigate(rolePath(savedId));
  }, [savedId, navigate]);

  const set = (key: Exclude<keyof typeof draft, 'requirementIds'>) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  // A form taken down since keeps showing, so saving does not drop the link unsaid.
  const formId = role?.applicationFormId ?? null;
  const forms =
    formId !== null && !choices.forms.some(({ id }) => id === formId)
      ? [...choices.forms, { id: formId, name: role?.applicationForm ?? 'A form no longer open' }]
      : choices.forms;

  const opened = useOpened(role);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const places = draft.places.trim() === '' ? null : Number(draft.places.trim());
      if (places !== null && (!Number.isInteger(places) || places < 1)) {
        refuseFields([
          {
            field: 'places',
            message: 'Enter the number of places as a whole number from 1, or leave it empty.',
          },
        ]);
      }
      const orNull = (value: string) => (value === '' ? null : value);
      const body = {
        ...draft,
        places,
        closesOn: orNull(draft.closesOn),
        applicationFormId: orNull(draft.applicationFormId),
        leadId: orNull(draft.leadId),
      };
      setSavedId(
        role === undefined
          ? (await call(createVolunteerRole, { body })).id
          : (
              await opened((options) =>
                call(updateVolunteerRole, { params: { roleId: role.id }, body }, options),
              )
            ).id,
      );
    }),
  );

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <TextField form={form} id="title" label="Title" value={draft.title} onChange={set('title')} />
      <TextField
        form={form}
        id="summary"
        label="Summary"
        hint="One or two sentences for the list of roles on the portal. Needed before you open it."
        value={draft.summary}
        onChange={set('summary')}
      />
      <AreaField
        form={form}
        id="description"
        label="What it involves (optional)"
        hint="What they will do, who they will work with and what they will get from it."
        rows={8}
        value={draft.description}
        onChange={set('description')}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          form={form}
          id="place"
          label="Where (optional)"
          value={draft.place}
          onChange={set('place')}
        />
        <TextField
          form={form}
          id="commitment"
          label="How much time (optional)"
          hint="Such as “Two hours a week”."
          value={draft.commitment}
          onChange={set('commitment')}
        />
        <TextField
          form={form}
          id="places"
          type="number"
          label="People needed (optional)"
          hint="Shown to staff only."
          value={draft.places}
          onChange={set('places')}
        />
        <TextField
          form={form}
          id="closesOn"
          type="date"
          label="Last day to apply (optional)"
          hint="It comes off the portal after this day."
          value={draft.closesOn}
          onChange={set('closesOn')}
        />
      </div>
      <ChoiceField
        form={form}
        id="applicationFormId"
        label="Application form (optional)"
        hint="A form you built in Forms that people answer when signed in. Without one, they send a short message."
        value={draft.applicationFormId}
        none="No form: ask for a message"
        onChange={set('applicationFormId')}
        options={named(forms)}
      />
      {choices.requirements.length > 0 && (
        <CheckboxGroup
          id="requirementIds"
          name="requirementIds"
          legend="What the role asks for"
          hint="Once someone applies, the portal shows them this list and where each stands. Add to it in Settings."
          values={draft.requirementIds}
          onValuesChange={(requirementIds) => {
            setDraft({ ...draft, requirementIds });
          }}
          options={choices.requirements.map(({ id, name }) => ({
            value: id,
            label: name,
          }))}
          error={form.errorFor('requirementIds')}
        />
      )}
      <ChoiceField
        form={form}
        id="leadId"
        label="Who looks after it (optional)"
        value={draft.leadId}
        none="No one yet"
        onChange={set('leadId')}
        options={named(choices.members, role?.lead)}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {role === undefined ? 'Save as a draft' : 'Save changes'}
        </Button>
        <LinkButton to={role === undefined ? VOLUNTEER_ROLES_PATH : rolePath(role.id)}>
          Cancel
        </LinkButton>
      </div>
    </form>
  );
}
