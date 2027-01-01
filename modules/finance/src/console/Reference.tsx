// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A finance system reference shown, and changed by a member who prepares
// payment runs (issue 206): the code the funder's own finance system knows
// a payee or a payment by. The ledger export puts it in its own column.

import { asProblem, Button, FormField, Input, useCan } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';
import type { SubmitEvent } from 'react';

import type { ReferenceAnswer, ReferenceSubject } from '../contracts/index.ts';
import { saveReference } from './loaders.ts';

interface ReferenceProps {
  subject: ReferenceSubject;
  subjectId: string;
  /** As it was read, with when it was last set. */
  saved: { readonly reference: string | null; readonly updatedAt: string | null };
  /** What the reference is for, for a screen reader: "the payee", "this payment". */
  label: string;
  onSaved: (saved: ReferenceAnswer) => void;
}

function ReferenceForm({
  subject,
  subjectId,
  saved,
  label,
  onSaved,
  onClose,
}: ReferenceProps & { onClose: () => void }) {
  const [value, setValue] = useState(saved.reference ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const pending = useRef(false);
  const opened = useOpened(saved);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    const trimmed = value.trim();
    try {
      const answer = await opened((options) =>
        saveReference(subject, subjectId, trimmed === '' ? null : trimmed, options),
      );
      onClose();
      onSaved(answer);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    } finally {
      pending.current = false;
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <FormField
        id={`reference-${subjectId}`}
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
      <Button onClick={onClose}>Cancel</Button>
    </form>
  );
}

export function ReferenceEditor(props: ReferenceProps) {
  const {
    saved: { reference },
    label,
  } = props;
  const canChange = useCan('finance.payment_runs.prepare');
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <ReferenceForm
        {...props}
        onClose={() => {
          setEditing(false);
        }}
      />
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className={reference === null ? 'text-muted' : 'text-ink'}>{reference ?? 'None'}</span>
      {canChange && (
        <Button
          onClick={() => {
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
