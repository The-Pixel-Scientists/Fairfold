// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  Button,
  buttonClassName,
  Dialog,
  EmptyState,
  ErrorSummary,
  Link,
  Notice,
  PageHeading,
  useCan,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import type { ButtonVariant, UseSubmit } from '@pixel-scientists/ui';
import { useId } from 'react';
import type { ReactNode } from 'react';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

const denied = {
  'finder.bids.read': {
    title: 'You cannot see bids',
    advice: 'Ask an administrator to give you access to Bid Manager.',
  },
  'finder.bids.manage': {
    title: 'You cannot write bids',
    advice: 'Ask an administrator to give you the right to.',
  },
} as const;

/** The page for someone who holds `permission`. Anyone else is told so, under the page's own title. */
export function Gate({
  permission,
  title,
  children,
}: {
  permission: keyof typeof denied;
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

/** For a value nobody has given yet. A screen reader hears the words, not a dash. */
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
}: {
  title: string;
  description: ReactNode;
  /** What the button does, such as "Refuse". */
  submit: string;
  tone?: 'primary' | 'danger';
  action: () => Promise<void>;
  onClose: () => void;
}) {
  const formId = useId();
  const form = useSubmit([], action);
  return (
    <Dialog
      open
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
  form,
  onClose,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** What the button does, such as "Save fund". */
  submit: string;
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
            variant="primary"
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

/**
 * What a page has just done, as a notice with a tick, read out politely, and
 * what went wrong, read out at once. Both live regions are always on the
 * page, so a screen reader hears the words that arrive in them.
 */
export function Said({ notice, problem }: { notice: string; problem: string }) {
  return (
    <>
      <div role="status" className="empty:hidden">
        {notice !== '' && <Notice tone="success" title={notice} />}
      </div>
      <div role="alert" className="empty:hidden">
        {problem !== '' && <Notice tone="danger" title={problem} />}
      </div>
    </>
  );
}

/** A button in a table's row or a list, named for what it acts on. */
export function RowButton({
  children,
  about,
  variant,
  onClick,
}: {
  children: string;
  /** What it acts on, for a screen reader, such as "Small Grants Fund". */
  about: string;
  /** `dangerOutline` where it opens a confirmation to remove something. */
  variant?: 'secondary' | 'dangerOutline';
  onClick: () => void;
}) {
  return (
    <Button variant={variant} onClick={onClick}>
      {children} <span className="sr-only">{about}</span>
    </Button>
  );
}

/** The next pages of a list read a page at a time, and a button for more. */
export function More({
  pending,
  problem,
  onMore,
}: {
  pending: boolean;
  problem: string;
  onMore: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button onClick={onMore} aria-disabled={pending || undefined}>
        Show more
      </Button>
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
    </div>
  );
}
