// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { Checkbox, useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { addFund, finderMessages, updateFund } from '../contracts/index.ts';
import type { Fund } from '../contracts/index.ts';
import {
  AmountField,
  amounts,
  AreaField,
  DayField,
  options,
  SelectField,
  TextField,
} from './Fields.tsx';
import type { Typed } from './Fields.tsx';
import { FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { refuse } from './refuse.ts';

/** Adds a fund, or changes one. A new one belongs to `funderId`, or to a funder chosen from `funders`. */
export function FundDialog({
  fund,
  funderId = '',
  funders = [],
  currency,
  onClose,
  onSaved,
}: {
  fund?: Fund;
  funderId?: string;
  funders?: readonly { id: string; name: string }[];
  currency: string;
  onClose: () => void;
  onSaved: (fund: Fund) => void;
}) {
  const [draft, setDraft] = useState({
    funderId,
    name: fund?.name ?? '',
    about: fund?.about ?? '',
    link: fund?.link ?? '',
    currency: fund?.currency ?? currency,
    smallestMinor: (fund?.smallestMinor ?? null) as Typed,
    largestMinor: (fund?.largestMinor ?? null) as Typed,
    opensOn: fund?.opensOn ?? null,
    closesOn: fund?.closesOn ?? null,
    decisionOn: fund?.decisionOn ?? null,
    archived: fund?.archived ?? false,
  });
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const opened = useOpened(fund);
  const form = useSubmit(
    [
      'funderId',
      'name',
      'about',
      'link',
      'smallestMinor',
      'largestMinor',
      'opensOn',
      'closesOn',
      'decisionOn',
    ],
    naming(topField, async () => {
      const { funderId: chosen, archived, smallestMinor, largestMinor, ...rest } = draft;
      const body = { ...rest, ...amounts({ smallestMinor, largestMinor }) };
      if (fund !== undefined) {
        onSaved(
          await opened((options) =>
            call(updateFund, { params: { fundId: fund.id }, body: { ...body, archived } }, options),
          ),
        );
        return;
      }
      if (chosen === '') {
        return refuse([{ field: 'body.funderId', message: finderMessages.funder }]);
      }
      onSaved(await call(addFund, { body: { ...body, funderId: chosen } }));
    }),
  );
  return (
    <FormDialog
      title={fund === undefined ? 'Add a fund' : `Change ${fund.name}`}
      submit="Save fund"
      form={form}
      onClose={onClose}
    >
      {fund === undefined && funderId === '' && (
        <SelectField
          id="funderId"
          label="Funder"
          hint="Not here? Add it under Funders first."
          form={form}
          value={draft.funderId}
          onChange={(value) => {
            change({ funderId: value });
          }}
        >
          <option value="">Choose a funder</option>
          {options(funders)}
        </SelectField>
      )}
      <TextField
        id="name"
        label="Name"
        form={form}
        value={draft.name}
        onChange={(name) => {
          change({ name });
        }}
      />
      <AreaField
        id="about"
        label="What it pays for"
        optional
        form={form}
        value={draft.about}
        onChange={(about) => {
          change({ about });
        }}
      />
      <TextField
        id="link"
        label="Where to read more"
        hint="The fund's own page, starting with https://."
        optional
        form={form}
        value={draft.link}
        onChange={(link) => {
          change({ link });
        }}
      />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <AmountField
          id="smallestMinor"
          label="Smallest it gives"
          optional
          form={form}
          currency={draft.currency}
          value={draft.smallestMinor}
          onChange={(smallestMinor) => {
            change({ smallestMinor });
          }}
        />
        <AmountField
          id="largestMinor"
          label="Largest it gives"
          optional
          form={form}
          currency={draft.currency}
          value={draft.largestMinor}
          onChange={(largestMinor) => {
            change({ largestMinor });
          }}
        />
      </div>
      <DayField
        id="opensOn"
        label="Opens"
        optional
        form={form}
        value={draft.opensOn}
        onChange={(opensOn) => {
          change({ opensOn });
        }}
      />
      <DayField
        id="closesOn"
        label="Closes"
        hint="Leave it empty for a fund that takes bids all year."
        optional
        form={form}
        value={draft.closesOn}
        onChange={(closesOn) => {
          change({ closesOn });
        }}
      />
      <DayField
        id="decisionOn"
        label="Decides"
        optional
        form={form}
        value={draft.decisionOn}
        onChange={(decisionOn) => {
          change({ decisionOn });
        }}
      />
      {fund !== undefined && (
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
