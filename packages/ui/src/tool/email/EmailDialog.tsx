// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The dialog an added email is shown in, from while it is read to when it is
// sent on. It is one dialog throughout, so focus stays in it and goes back
// to where it was at the end.

import { useId } from 'react';
import type { ReactNode } from 'react';

import { Button, Dialog, ErrorSummary, LoadingState } from '../../index.ts';
import type { UseLoad, UseSubmit } from '../../index.ts';

export function EmailDialog<T>({
  title,
  description,
  loaded: { state, retry },
  refused = null,
  submit,
  form,
  onClose,
  children,
}: {
  title: string;
  /** What will happen to the email, shown once it is read. */
  description: string;
  loaded: UseLoad<T>;
  /** Why this email cannot be used here, in place of the form. */
  refused?: string | null;
  /** What the button does, such as "File it". */
  submit: string;
  form: UseSubmit;
  onClose: () => void;
  /** The email and what to choose about it. */
  children: (email: T) => ReactNode;
}) {
  const formId = useId();
  const { status } = state;
  const ready = status === 'ready' && refused === null;
  return (
    <Dialog
      open
      wide
      title={title}
      {...(ready && { description })}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      actions={
        <>
          <Button onClick={onClose}>{ready || status === 'loading' ? 'Cancel' : 'Close'}</Button>
          {status === 'failed' && <Button onClick={retry}>Try again</Button>}
          {ready && (
            <Button
              type="submit"
              form={formId}
              variant="primary"
              aria-disabled={form.pending || undefined}
            >
              {submit}
            </Button>
          )}
        </>
      }
    >
      {status === 'loading' && <LoadingState label="Reading the email" />}
      {(status === 'failed' || (status === 'ready' && refused !== null)) && (
        <p role="alert" className="text-body font-medium text-ink">
          {status === 'failed' ? state.message : refused}
        </p>
      )}
      {ready && (
        <form id={formId} noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          {children(state.value)}
        </form>
      )}
    </Dialog>
  );
}
