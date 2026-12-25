// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Noting a gap and changing one. The place, the theme and the years are
// fixed once a gap is noted, as its figures are for those.

import { call } from '@pixel-scientists/domain/api';
import {
  DateInput,
  FormField,
  Input,
  Select,
  Textarea,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { noteGap, regionCodes, regionName, updateGap } from '../contracts/index.ts';
import type { Gap } from '../contracts/index.ts';
import { yearsToChoose, type NamedYear } from './Choices.tsx';
import { loadOwners, loadStages, loadThemes } from './loaders.ts';
import { FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';

interface Shared {
  readonly title: string;
  readonly why: string;
  readonly ownerId: string;
  readonly reviewOn: string | null;
}

/** Title, reason, who looks after it and when to look again: the same on both dialogs. */
function SharedFields({
  draft,
  onChange,
  form,
  owner = null,
}: {
  draft: Shared;
  onChange: (change: Partial<Shared>) => void;
  form: UseSubmit;
  /** Who looks after it already, so somebody who has left can be taken off. */
  owner?: Gap['owner'];
}) {
  const { state } = useLoad(loadOwners);
  const staff = state.status === 'ready' ? state.value.members : [];
  const members =
    owner === null || staff.some(({ id }) => id === owner.id) ? staff : [...staff, owner];
  return (
    <>
      <FormField id="title" label="What is missing" error={form.errorFor('title')}>
        <Input
          value={draft.title}
          autoComplete="off"
          onChange={(event) => {
            onChange({ title: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="why"
        label="Why it matters"
        hint="What you have heard, and from where. Leave out anything that says who a person is."
        optional
        error={form.errorFor('why')}
      >
        <Textarea
          rows={4}
          value={draft.why}
          onChange={(event) => {
            onChange({ why: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField id="ownerId" label="Who looks after it" optional error={form.errorFor('ownerId')}>
        <Select
          value={draft.ownerId}
          onChange={(event) => {
            onChange({ ownerId: event.currentTarget.value });
          }}
        >
          <option value="">Nobody yet</option>
          {members.map(({ id, name }) => (
            <option key={id} value={id}>
              {name ?? 'Someone who has left'}
            </option>
          ))}
        </Select>
      </FormField>
      <DateInput
        legend="When to look again (optional)"
        id="reviewOn"
        hint="It shows as something to do from that day."
        error={form.errorFor('reviewOn')}
        value={draft.reviewOn}
        onChange={(reviewOn) => {
          onChange({ reviewOn });
        }}
      />
    </>
  );
}

const orNull = (value: string) => (value === '' ? null : value);

export function NoteGapDialog({
  place = null,
  themeId = '',
  from,
  to,
  onClose,
  onNoted,
}: {
  place?: string | null;
  themeId?: string;
  from: NamedYear;
  to: NamedYear;
  onClose: () => void;
  onNoted: (gap: Gap) => void;
}) {
  const { state } = useLoad(loadThemes);
  const themes = state.status === 'ready' ? state.value.themes : [];
  const [draft, setDraft] = useState({
    title: '',
    why: '',
    ownerId: '',
    reviewOn: null as string | null,
    place: place ?? '',
    themeId,
    from: from.year,
    to: to.year,
  });
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const form = useSubmit(
    ['title', 'why', 'place', 'themeId', 'from', 'to', 'ownerId', 'reviewOn'],
    naming(topField, async () => {
      onNoted(
        await call(noteGap, {
          body: {
            ...draft,
            place: orNull(draft.place),
            themeId: orNull(draft.themeId),
            ownerId: orNull(draft.ownerId),
          },
        }),
      );
    }),
  );
  const years = yearsToChoose(to, Math.max(to.year, new Date().getUTCFullYear()));
  const year = (field: 'from' | 'to', label: string) => (
    <FormField id={field} label={label} error={form.errorFor(field)} className="min-w-0 flex-1">
      <Select
        value={draft[field]}
        onChange={(event) => {
          change({ [field]: Number(event.currentTarget.value) });
        }}
      >
        {years.map(({ year: value, name }) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </Select>
    </FormField>
  );
  return (
    <FormDialog
      title="Note a gap"
      description="The figures of today are kept with it, so you can see what has changed when you look again."
      submit="Note gap"
      form={form}
      onClose={onClose}
    >
      <FormField id="place" label="Place" error={form.errorFor('place')}>
        <Select
          value={draft.place}
          onChange={(event) => {
            change({ place: event.currentTarget.value });
          }}
        >
          <option value="">Anywhere</option>
          {regionCodes.map((code) => (
            <option key={code} value={code}>
              {regionName(code)}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="themeId" label="Theme" error={form.errorFor('themeId')}>
        <Select
          value={draft.themeId}
          onChange={(event) => {
            change({ themeId: event.currentTarget.value });
          }}
        >
          <option value="">Any theme</option>
          {themes
            .filter(({ archived }) => !archived)
            .map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </Select>
      </FormField>
      <div className="flex flex-wrap gap-4">
        {year('from', 'First year')}
        {year('to', 'Last year')}
      </div>
      <SharedFields draft={draft} onChange={change} form={form} />
    </FormDialog>
  );
}

export function EditGapDialog({
  gap,
  onClose,
  onSaved,
}: {
  gap: Gap;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { state } = useLoad(loadStages);
  const opened = useOpened(gap);
  const stages = state.status === 'ready' ? state.value.stages : [gap.stage];
  const [draft, setDraft] = useState({
    title: gap.title,
    why: gap.why ?? '',
    ownerId: gap.owner?.id ?? '',
    reviewOn: gap.reviewOn,
    stageId: gap.stage.id,
  });
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const form = useSubmit(
    ['stageId', 'title', 'why', 'ownerId', 'reviewOn'],
    naming(topField, async () => {
      const body = { ...draft, ownerId: orNull(draft.ownerId) };
      await opened((options) => call(updateGap, { params: { gapId: gap.id }, body }, options));
      onSaved();
    }),
  );
  return (
    <FormDialog title="Change this gap" submit="Save gap" form={form} onClose={onClose}>
      <FormField id="stageId" label="Stage" error={form.errorFor('stageId')}>
        <Select
          value={draft.stageId}
          onChange={(event) => {
            change({ stageId: event.currentTarget.value });
          }}
        >
          {stages
            .filter(
              (stage) => !('archived' in stage && stage.archived) || stage.id === gap.stage.id,
            )
            .map(({ id, name, closes }) => (
              <option key={id} value={id}>
                {closes ? `${name} (finishes it)` : name}
              </option>
            ))}
        </Select>
      </FormField>
      <SharedFields draft={draft} onChange={change} form={form} owner={gap.owner} />
    </FormDialog>
  );
}
