// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's indicators (Impact) as questions a progress report can ask.
// Picking one adds a question made from it: its name, its unit in the hint
// and its limits. The question is linked to the indicator, so each answer
// arrives in Impact for a person to accept. The link shows on the question,
// and the manager can undo it, which keeps the question as a plain one.

import {
  fieldsOf,
  measuresOf,
  type AskableIndicator,
  type FormDefinition,
  type FormField,
} from '@pixel-scientists/domain/forms';
import { useState } from 'react';

import { Button } from '../Button.tsx';
import { FormField as Field, Select } from '../FormField.tsx';

/** A button that opens a list of the funder's indicators by framework, and adds the one picked. */
export function AddIndicator({
  indicators,
  definition,
  onAdd,
}: {
  indicators: readonly AskableIndicator[];
  definition: FormDefinition;
  onAdd: (indicator: AskableIndicator) => void;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState('');
  if (indicators.length === 0) return null;
  const asked = new Set(fieldsOf(definition).map((field) => measuresOf(field)?.indicatorId));
  const frameworks = [
    ...new Map(indicators.map(({ frameworkId, framework }) => [frameworkId, framework])),
  ];

  if (!open) {
    return (
      <Button
        id="add-indicator"
        className="self-start"
        onClick={() => {
          setOpen(true);
        }}
      >
        Add an indicator
      </Button>
    );
  }
  const close = () => {
    setPicked('');
    setOpen(false);
  };
  return (
    <div className="flex flex-col gap-3 rounded-md border border-divider bg-surface p-4">
      <Field
        id="indicator"
        label="Which indicator should this form ask for?"
        hint="Each answer goes to Impact when the report is sent. It counts once someone accepts it there."
      >
        <Select
          value={picked}
          onChange={(event) => {
            setPicked(event.currentTarget.value);
          }}
        >
          <option value="">Choose an indicator</option>
          {frameworks.map(([frameworkId, name]) => (
            <optgroup key={frameworkId} label={name}>
              {indicators
                .filter((indicator) => indicator.frameworkId === frameworkId)
                .map(({ indicatorId, name: label }) => (
                  <option key={indicatorId} value={indicatorId} disabled={asked.has(indicatorId)}>
                    {label}
                    {asked.has(indicatorId) ? ', already asked' : ''}
                  </option>
                ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          aria-disabled={picked === '' || undefined}
          onClick={() => {
            const indicator = indicators.find(({ indicatorId }) => indicatorId === picked);
            if (indicator === undefined) return;
            close();
            onAdd(indicator);
          }}
        >
          Add this indicator
        </Button>
        <Button variant="quiet" onClick={close}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** On a question that asks for an indicator: which, what happens to the answer, and a way to unlink it. */
export function LinkedIndicator({
  field,
  indicators,
  onChange,
}: {
  field: FormField;
  /** None while they load or when the member may not read them. */
  indicators: readonly AskableIndicator[] | undefined;
  onChange: (field: FormField) => void;
}) {
  const link = measuresOf(field);
  if (link === undefined) return null;
  const source = indicators?.find(({ indicatorId }) => indicatorId === link.indicatorId);
  return (
    <div className="flex flex-col gap-2 rounded-md border border-accent/40 bg-accent-soft p-3 text-body text-ink">
      <p>
        {source === undefined ? (
          'This question asks for an indicator.'
        ) : (
          <>
            This question asks for the indicator{' '}
            <strong className="font-semibold">{source.name}</strong> in {source.framework}.
          </>
        )}{' '}
        Each answer goes to Impact when the report is sent, for someone to accept.
        {indicators !== undefined &&
          source === undefined &&
          ' The indicator has been removed or its framework archived, so its answers stay in the report alone.'}
      </p>
      <div>
        <Button
          variant="quiet"
          onClick={() => {
            const plain = { ...field };
            if ('measures' in plain) delete plain.measures;
            onChange(plain);
          }}
        >
          Stop sending answers to Impact
        </Button>
      </div>
    </div>
  );
}
