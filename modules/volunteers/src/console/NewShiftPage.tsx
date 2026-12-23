// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { addDays, instantAt, todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorSummary,
  PageHeader,
  useLoad,
  useNavigate,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { createVolunteerShifts, formatDay } from '../contracts/index.ts';
import type { RoleSummary } from '../contracts/index.ts';
import { AreaField, ChoiceField, TextField, titled } from './fields.tsx';
import { anId, useFilters } from './filters.tsx';
import { loadRoles } from './loaders.ts';
import { Gate, LinkButton } from './Page.tsx';
import { shiftPath, SHIFTS_PATH, VOLUNTEER_ROLES_PATH, VOLUNTEERS_PATH } from './paths.ts';
import { chosen, naming, refuseFields, topField } from './problems.ts';
import { count } from './words.ts';

const known = { role: anId };

function Form({ roles }: { roles: readonly RoleSummary[] }) {
  const navigate = useNavigate();
  const timeZone = useTenantTimeZone();
  const [filters] = useFilters(known);
  const [draft, setDraft] = useState(() => ({
    roleId: roles.some(({ id }) => id === filters.role) ? (filters.role ?? '') : '',
    day: addDays(todayIn(timeZone), 1),
    starts: '10:00',
    ends: '13:00',
    place: '',
    places: '2',
    weeks: '1',
    note: '',
  }));
  const [selfBooking, setSelfBooking] = useState(true);
  const set = (key: keyof typeof draft) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  const weeks = Number(draft.weeks);
  const lastDay =
    Number.isInteger(weeks) && weeks > 1 && weeks <= 52 && draft.day !== ''
      ? addDays(draft.day, (weeks - 1) * 7)
      : null;
  const form = useSubmit(
    ['roleId', 'day', 'startsAt', 'endsAt', 'weeks', 'places', 'place', 'note'],
    naming(topField, async () => {
      const roleId = chosen('roleId', draft.roleId, 'Choose a role.');
      if (draft.day === '') refuseFields([{ field: 'day', message: 'Enter the day.' }]);
      // A shift that ends at or before it starts runs past midnight.
      const lastly = draft.ends <= draft.starts ? addDays(draft.day, 1) : draft.day;
      const startsAt = instantAt(timeZone, `${draft.day}T${draft.starts}`);
      const endsAt = instantAt(timeZone, `${lastly}T${draft.ends}`);
      refuseFields([
        ...(startsAt === null ? [{ field: 'startsAt', message: 'Enter when it starts.' }] : []),
        ...(endsAt === null ? [{ field: 'endsAt', message: 'Enter when it ends.' }] : []),
      ]);
      if (startsAt === null || endsAt === null) return;
      const made = await call(createVolunteerShifts, {
        body: {
          roleId,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          place: draft.place,
          note: draft.note,
          places: Number(draft.places),
          selfBooking,
          weeks,
        },
      });
      navigate(shiftPath(made.id));
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <ChoiceField
        form={form}
        id="roleId"
        label="Role"
        value={draft.roleId}
        onChange={(roleId) => {
          const role = roles.find(({ id }) => id === roleId);
          setDraft({ ...draft, roleId, place: draft.place || (role?.place ?? '') });
        }}
        options={titled(roles)}
      />
      <div className="grid gap-5 sm:grid-cols-3">
        <TextField
          form={form}
          id="day"
          type="date"
          label="Day"
          value={draft.day}
          onChange={set('day')}
        />
        <TextField
          form={form}
          id="startsAt"
          type="time"
          label="Starts"
          value={draft.starts}
          onChange={set('starts')}
        />
        <TextField
          form={form}
          id="endsAt"
          type="time"
          label="Ends"
          value={draft.ends}
          onChange={set('ends')}
        />
      </div>
      <TextField
        form={form}
        id="weeks"
        type="number"
        label="How many weeks"
        hint={
          lastDay === null
            ? '1 makes one shift. 6 makes the same shift on the same day for six weeks.'
            : `Makes ${count(weeks)} shifts, the last on ${formatDay(lastDay)}.`
        }
        value={draft.weeks}
        onChange={set('weeks')}
      />
      <TextField
        form={form}
        id="places"
        type="number"
        label="People needed on each"
        value={draft.places}
        onChange={set('places')}
      />
      <TextField
        form={form}
        id="place"
        label="Where (optional)"
        value={draft.place}
        onChange={set('place')}
      />
      <AreaField
        form={form}
        id="note"
        label="Note for volunteers (optional)"
        hint="People with a place read this on the portal, such as what to bring."
        rows={3}
        value={draft.note}
        onChange={set('note')}
      />
      <Checkbox
        id="selfBooking"
        label="Volunteers active in the role can take a place on the portal"
        checked={selfBooking}
        onCheckedChange={setSelfBooking}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {lastDay === null ? 'Make shift' : 'Make shifts'}
        </Button>
        <LinkButton to={SHIFTS_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Body() {
  const { state, retry } = useLoad(loadRoles);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {({ roles }) => {
        const usable = roles.filter(({ status }) => status !== 'draft');
        return usable.length === 0 ? (
          <EmptyState
            title="Open a role first"
            action={<LinkButton to={VOLUNTEER_ROLES_PATH}>See your roles</LinkButton>}
          >
            <p>A shift is for a role, and people active in the role fill it.</p>
          </EmptyState>
        ) : (
          <Form roles={usable} />
        );
      }}
    </WhenLoaded>
  );
}

export default function NewShiftPage() {
  return (
    <Gate permission="volunteers.records.manage" title="Make a shift">
      <PageHeader
        title="Make a shift"
        breadcrumbs={[
          { label: 'Volunteers', to: VOLUNTEERS_PATH },
          { label: 'Shifts', to: SHIFTS_PATH },
          { label: 'Make a shift' },
        ]}
      />
      <Body />
    </Gate>
  );
}
