// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { Button, ErrorSummary, FormField, formText, Select, useSubmit } from '@pixel-scientists/ui';
import type { ButtonVariant } from '@pixel-scientists/ui';
import { useId } from 'react';

import type { Action } from './useAction.ts';

/** What the last action did, read out politely, and what went wrong, read out at once. */
export function Said({ action }: { action: Action }) {
  return (
    <>
      <p role="status" className="text-body text-ink empty:hidden">
        {action.notice}
      </p>
      {action.problem !== '' && (
        <p role="alert" className="text-body font-medium text-danger">
          {action.problem}
        </p>
      )}
    </>
  );
}

/**
 * A choice from a short list and a button that acts on it, such as the reason
 * for rejecting. `act` throws the API's problem on failure.
 */
export function ChoiceForm<T extends string>({
  label,
  hint,
  options,
  required,
  submit,
  variant = 'secondary',
  act,
}: {
  label: string;
  hint?: string;
  options: Readonly<Record<T, string>>;
  /** What to say when nothing is chosen, such as "Choose a reason." */
  required: string;
  submit: string;
  variant?: ButtonVariant;
  act: (choice: T) => Promise<void>;
}) {
  const id = useId();
  const form = useSubmit([id], async (data) => {
    const choice = formText(data, id);
    if (!Object.hasOwn(options, choice)) throw new ProblemError(400, required);
    await act(choice as T);
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-3">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <div className="flex flex-wrap items-end gap-3">
        <FormField
          id={id}
          label={label}
          {...(hint === undefined ? {} : { hint })}
          error={form.errorFor(id)}
          className="w-96"
        >
          <Select name={id} defaultValue="">
            <option value="" disabled>
              Choose one
            </option>
            {(Object.entries(options) as [T, string][]).map(([value, words]) => (
              <option key={value} value={value}>
                {words}
              </option>
            ))}
          </Select>
        </FormField>
        <Button type="submit" variant={variant} aria-disabled={form.pending || undefined}>
          {submit}
        </Button>
      </div>
    </form>
  );
}
