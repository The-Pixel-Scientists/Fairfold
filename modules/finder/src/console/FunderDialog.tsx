// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { Checkbox, useCan, useLoad, useSubmit } from '@pixel-scientists/ui';
import { PickedField, useOpened } from '@pixel-scientists/ui/tool';
import type { Found } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { addFunder, updateFunder } from '../contracts/index.ts';
import type { Funder } from '../contracts/index.ts';
import { AreaField, options, SelectField, TextField } from './Fields.tsx';
import { loadOwners } from './loaders.ts';
import { FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';

/** Adds a funder, or changes one. `suggested` is one the Funding Map found. */
export function FunderDialog({
  funder,
  suggested,
  onClose,
  onSaved,
}: {
  funder?: Funder;
  suggested?: { name: string; openFunderId: string };
  onClose: () => void;
  onSaved: (funder: Funder) => void;
}) {
  const { state } = useLoad(loadOwners);
  const searches = useCan('party.records.read');
  const crm = useCan('crm.records.read');
  const [draft, setDraft] = useState({
    name: funder?.name ?? suggested?.name ?? '',
    website: funder?.website ?? '',
    about: funder?.about ?? '',
    ownerId: funder?.owner?.id ?? '',
    archived: funder?.archived ?? false,
  });
  const linked = funder?.organisation ?? null;
  const [organisation, setOrganisation] = useState<Found | null>(
    linked === null ? null : { id: linked.id, label: linked.name },
  );
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const opened = useOpened(funder);
  const form = useSubmit(
    ['name', 'website', 'about', 'ownerId', 'organisationId'],
    naming(topField, async () => {
      const { archived, ownerId, ...words } = draft;
      const body = {
        ...words,
        ownerId: ownerId === '' ? null : ownerId,
        openFunderId: funder?.openFunderId ?? suggested?.openFunderId ?? null,
        organisationId: organisation?.id ?? null,
      };
      onSaved(
        await (funder === undefined
          ? call(addFunder, { body })
          : opened((options) =>
              call(
                updateFunder,
                { params: { funderId: funder.id }, body: { ...body, archived } },
                options,
              ),
            )),
      );
    }),
  );
  const owners = state.status === 'ready' ? state.value.owners : [];
  const held = funder?.owner ?? null;
  return (
    <FormDialog
      title={funder === undefined ? 'Add a funder' : `Change ${funder.name}`}
      submit="Save funder"
      form={form}
      onClose={onClose}
    >
      <TextField
        id="name"
        label="Name"
        form={form}
        value={draft.name}
        onChange={(name) => {
          change({ name });
        }}
      />
      <TextField
        id="website"
        label="Website"
        optional
        form={form}
        value={draft.website}
        onChange={(website) => {
          change({ website });
        }}
      />
      <AreaField
        id="about"
        label="What they are like"
        hint="What they pay for, what they do not, and how they like to be asked."
        optional
        form={form}
        value={draft.about}
        onChange={(about) => {
          change({ about });
        }}
      />
      <SelectField
        id="ownerId"
        label="Who keeps in touch with them"
        optional
        form={form}
        value={draft.ownerId}
        onChange={(ownerId) => {
          change({ ownerId });
        }}
      >
        <option value="">Nobody yet</option>
        {options(
          held === null || owners.some(({ id }) => id === held.id) ? owners : [held, ...owners],
        )}
      </SelectField>
      {searches && crm && (
        <PickedField
          id="organisationId"
          label="Their record in CRM (optional)"
          hint="Search by name. If they have no record yet, add them in CRM first. Their page there then shows your bids to them."
          another="Choose another"
          kind="party.organisation"
          picked={organisation}
          onChange={setOrganisation}
          error={form.errorFor('organisationId')}
        />
      )}
      {funder !== undefined && (
        <Checkbox
          label="No longer followed, so it is left out of lists"
          checked={draft.archived}
          onCheckedChange={(archived) => {
            change({ archived });
          }}
        />
      )}
    </FormDialog>
  );
}
