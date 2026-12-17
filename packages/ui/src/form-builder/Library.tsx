// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own fields (Settings, Your own fields) as questions the form
// can ask. Picking one adds a question made from the field: its name, hint,
// kind and choices. The question is linked to the field, so the answer is
// saved to the record when the form is sent. The link shows on the question,
// and the manager can undo it, which keeps the question as a plain one.

import {
  askableFields,
  savesToOf,
  type FormDefinition,
  type FormField,
  type SavedRecord,
} from '@pixel-scientists/domain/forms';
import { fieldsOf } from '@pixel-scientists/domain/forms';
import type { CustomField } from '@pixel-scientists/domain/platform';
import { customFieldTypes } from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import { Button } from '../Button.tsx';
import { useLoad } from '../data/useLoad.tsx';
import { FormField as Field, Select } from '../FormField.tsx';

/** The fields a form can ask, and the records its answers can be saved to. */
export interface FieldLibrary {
  readonly fields: readonly CustomField[];
  readonly records: readonly SavedRecord[];
}

/** What each record is called where a form saves to it. */
export const recordWords: Record<SavedRecord, { group: string; owner: string }> = {
  grant: { group: 'Application and grant', owner: 'the application or grant' },
  organisation: { group: 'Organisation', owner: "the applicant organisation's record" },
  person: { group: 'Person', owner: 'the record of the person who answers' },
};

const valueOf = (record: SavedRecord, key: string) => `${record}:${key}`;

/** The fields the form already asks, as `record:key`. */
function asked(definition: FormDefinition): Set<string> {
  return new Set(
    fieldsOf(definition).flatMap((field) => {
      const link = savesToOf(field);
      return link === undefined ? [] : [valueOf(link.record, link.key)];
    }),
  );
}

/** A button that opens a list of the funder's fields, and adds the one picked. */
export function AddFromLibrary({
  library,
  definition,
  onAdd,
}: {
  library: FieldLibrary;
  definition: FormDefinition;
  onAdd: (field: CustomField, record: SavedRecord) => void;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState('');
  const choices = askableFields(library.fields, library.records);
  if (choices.length === 0) return null;
  const used = asked(definition);
  const groups = library.records
    .map((record) => ({ record, items: choices.filter((choice) => choice.record === record) }))
    .filter(({ items }) => items.length > 0);

  if (!open) {
    return (
      <Button
        id="add-library-field"
        className="self-start"
        onClick={() => {
          setOpen(true);
        }}
      >
        Add one of your fields
      </Button>
    );
  }
  const add = () => {
    const choice = choices.find(({ field, record }) => valueOf(record, field.key) === picked);
    if (choice === undefined) return;
    onAdd(choice.field, choice.record);
    setPicked('');
    setOpen(false);
  };
  return (
    <div className="flex flex-col gap-3 rounded-md border border-divider bg-surface p-4">
      <Field
        id="library-field"
        label="Which of your fields should this form ask?"
        hint="The question copies the field's name, hint and choices. Each answer is saved to the record when the form is sent."
      >
        <Select
          value={picked}
          onChange={(event) => {
            setPicked(event.currentTarget.value);
          }}
        >
          <option value="">Choose a field</option>
          {groups.map(({ record, items }) => (
            <optgroup key={record} label={recordWords[record].group}>
              {items.map(({ field }) => {
                const value = valueOf(record, field.key);
                const taken = used.has(value);
                return (
                  <option key={value} value={value} disabled={taken}>
                    {field.label} ({customFieldTypes[field.type].toLowerCase()})
                    {taken ? ', already asked' : ''}
                  </option>
                );
              })}
            </optgroup>
          ))}
        </Select>
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" aria-disabled={picked === '' || undefined} onClick={add}>
          Add question
        </Button>
        <Button
          variant="quiet"
          onClick={() => {
            setOpen(false);
            setPicked('');
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** On a question that is one of the funder's fields: which, where the answer goes, and a way to unlink it. */
export function LinkedField({
  field,
  library,
  onChange,
}: {
  field: FormField;
  library: FieldLibrary | undefined;
  onChange: (field: FormField) => void;
}) {
  const link = savesToOf(field);
  if (link === undefined || field.type === 'content') return null;
  const source = library?.fields.find(({ key }) => key === link.key);
  const name = source?.label ?? link.key;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-accent/40 bg-accent-soft p-3 text-body text-ink">
      <p>
        This question is your field <strong className="font-semibold">{name}</strong>. Each answer
        is saved to {recordWords[link.record].owner} when the form is sent.
        {source === undefined && ' The field has been removed in settings, so nothing is saved.'}
      </p>
      <div>
        <Button
          variant="quiet"
          onClick={() => {
            const plain = { ...field };
            delete plain.savesTo;
            onChange(plain);
          }}
        >
          Stop saving answers to the field
        </Button>
      </div>
    </div>
  );
}

/**
 * The library a builder page offers, once it has loaded: nothing while it
 * loads or if it fails, so the builder never waits on it. Define `load` once,
 * outside any component.
 */
export function useFieldLibrary(
  load: () => Promise<{ readonly fields: readonly CustomField[] }>,
  records: readonly SavedRecord[],
): FieldLibrary | undefined {
  const { state } = useLoad(load);
  return state.status === 'ready' ? { fields: state.value.fields, records } : undefined;
}
