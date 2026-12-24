// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Pieces every tool's staff pages are made of.

import { useId } from 'react';
import type { ReactNode } from 'react';

import {
  AccessAdvice,
  Button,
  buttonClassName,
  Dialog,
  EmptyState,
  ErrorSummary,
  Link,
  PageHeading,
  useCan,
  useParams,
  useSubmit,
} from '../index.ts';
import type { ButtonVariant, UseSubmit } from '../index.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

/** What someone reads on a page they may not open. */
export interface Denied {
  title: string;
  advice: string;
}

/**
 * A tool's gate: the page for someone who holds `permission`, and for anyone
 * else what `denied` says, under the page's own title.
 */
export function gateFor<const P extends string>(denied: Readonly<Record<P, Denied>>) {
  return function Gate({
    permission,
    title,
    children,
  }: {
    permission: P & Parameters<typeof useCan>[0];
    title: string;
    children: ReactNode;
  }) {
    if (useCan(permission)) return <div className="flex flex-col gap-stack">{children}</div>;
    return (
      <div className="flex flex-col gap-stack">
        <PageHeading>{title}</PageHeading>
        <EmptyState title={denied[permission].title}>
          <AccessAdvice>{denied[permission].advice}</AccessAdvice>
        </EmptyState>
      </div>
    );
  };
}

/** A link that looks like a button, for going to another page. */
export function LinkButton({
  to,
  variant = 'secondary',
  children,
}: {
  to: string;
  variant?: ButtonVariant;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={buttonClassName(variant)}>
      {children}
    </Link>
  );
}

/** A heading over a table or list, so heading navigation finds it. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold tracking-tight text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** For a value there is none of. A screen reader hears the words, not a dash. */
export function None({ words = 'None' }: { words?: string }) {
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">{words}</span>
    </>
  );
}

/**
 * Asks before something that cannot be taken back. `action` does it; the
 * page closes the dialog. A refusal is said under the question, and focus
 * goes to it.
 */
export function ConfirmDialog({
  title,
  description,
  submit,
  tone = 'primary',
  action,
  onClose,
  paused = false,
}: {
  title: string;
  description: ReactNode;
  /** What the button does, such as "Cancel shift". */
  submit: string;
  tone?: 'primary' | 'danger';
  action: () => Promise<void>;
  onClose: () => void;
  /** Out of the way, and still here to say what went wrong, while the person confirms it is them. */
  paused?: boolean;
}) {
  const formId = useId();
  const form = useSubmit([], action);
  return (
    <Dialog
      open={!paused}
      wide
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      description={description}
      actions={
        <>
          <Button onClick={onClose}>Go back</Button>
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
      <form id={formId} noValidate onSubmit={form.onSubmit}>
        {form.errors[0] && (
          <p role="alert" className="text-body font-medium text-danger">
            {form.errors[0].message}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/** A dialog holding a short form: `form` submits it, and its problems are summed up above the boxes. */
export function FormDialog({
  title,
  description,
  submit,
  tone = 'primary',
  form,
  onClose,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** What the button does, such as "Add shift". */
  submit: string;
  tone?: 'primary' | 'danger';
  form: UseSubmit;
  onClose: () => void;
  children: ReactNode;
}) {
  const formId = useId();
  return (
    <Dialog
      open
      wide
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
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {children}
      </form>
    </Dialog>
  );
}
