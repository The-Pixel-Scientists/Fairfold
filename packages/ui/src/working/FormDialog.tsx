// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId } from 'react';
import type { ReactNode } from 'react';

import type { UseSubmit } from '../auth/useSubmit.ts';
import { Button } from '../Button.tsx';
import { Dialog } from '../dialog/index.ts';
import { ErrorSummary } from '../ErrorSummary.tsx';

export interface FormDialogProps {
  title: string;
  description?: ReactNode;
  /** What the button does, such as "Save period". */
  submit: string;
  tone?: 'primary' | 'danger';
  form: UseSubmit;
  onClose: () => void;
  /** Steps aside, with what was typed kept, while the person confirms it is them. */
  paused?: boolean;
  children?: ReactNode;
}

/**
 * A dialog around a form. Problems with a field go in the error summary and
 * beside the field; without fields, as when it only asks a question, the
 * problem is said under the question. Focus goes to the problem.
 */
export function FormDialog({
  title,
  description,
  submit,
  tone = 'primary',
  form,
  onClose,
  paused = false,
  children,
}: FormDialogProps) {
  const formId = useId();
  return (
    <Dialog
      open={!paused}
      wide={children !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      {...(description === undefined ? {} : { description })}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            form={formId}
            variant={tone}
            aria-disabled={form.pending || undefined}
          >
            {submit}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        {children === undefined ? (
          form.errors[0] && (
            <p role="alert" className="text-body font-medium text-danger">
              {form.errors[0].message}
            </p>
          )
        ) : (
          <ErrorSummary key={form.attempt} errors={form.errors} />
        )}
        {children}
      </form>
    </Dialog>
  );
}
