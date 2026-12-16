// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A finance system reference shown, and changed by a member who prepares
// payment runs (issue 206): the code the funder's own finance system knows
// a payee or a payment by. The ledger export puts it in its own column.

import { asProblem, Button, FormField, Input, useCan } from '@pixel-scientists/ui';
import { useRef, useState } from 'react';
import type { SubmitEvent } from 'react';

import type { ReferenceSubject } from '../contracts/index.ts';
import { saveReference } from './loaders.ts';

export function ReferenceEditor({
  subject,
  subjectId,
  reference,
  label,
  onSaved,
}: {
  subject: ReferenceSubject;
  subjectId: string;
  reference: string | null;
  /** What the reference is for, for a screen reader: "the payee", "this payment". */
  label: string;
  onSaved: (reference: string | null) => void;
}) {
  const canChange = useCan('finance.payment_runs.prepare');
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const pending = useRef(false);
  const id = `reference-${subjectId}`;

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    const trimmed = value.trim();
    try {
      const saved = await saveReference(subject, subjectId, trimmed === '' ? null : trimmed);
      setEditing(false);
      setProblem(null);
      onSaved(saved.reference);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    } finally {
      pending.current = false;
    }
  }

  if (editing) {
    return (
      <form
        noValidate
        onSubmit={(event) => {
          void submit(event);
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <FormField
          id={id}
          label={`Reference for ${label}`}
          hint="Leave it empty to take it away."
          error={problem ?? undefined}
          className="w-full max-w-xs"
        >
          <Input
            value={value}
            autoComplete="off"
            maxLength={60}
            onChange={(event) => {
              setValue(event.currentTarget.value);
            }}
          />
        </FormField>
        <Button type="submit" variant="primary">
          Save
        </Button>
        <Button
          onClick={() => {
            setEditing(false);
            setProblem(null);
          }}
        >
          Cancel
        </Button>
      </form>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className={reference === null ? 'text-muted' : 'text-ink'}>{reference ?? 'None'}</span>
      {canChange && (
        <Button
          variant="quiet"
          onClick={() => {
            setValue(reference ?? '');
            setEditing(true);
          }}
        >
          {reference === null ? 'Add' : 'Change'}
          <span className="sr-only"> the reference for {label}</span>
        </Button>
      )}
    </span>
  );
}
