// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  Button,
  buttonClassName,
  Dialog,
  EmptyState,
  ErrorSummary,
  Link,
  PageHeading,
  SectionTabs,
  useCan,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import type { ButtonVariant, UseSubmit } from '@pixel-scientists/ui';
import { useId } from 'react';
import type { ReactNode } from 'react';

import {
  ENGAGE_PATH,
  EVENTS_PATH,
  MAILING_SERVICE_PATH,
  PUBLIC_PAGE_PATH,
  STORIES_PATH,
  TEMPLATES_PATH,
} from './paths.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

const denied = {
  'engage.mailings.read': {
    title: 'You cannot see mailings',
    advice: 'Ask an administrator at your organisation to give you access to Communications.',
  },
  'engage.mailings.manage': {
    title: 'You cannot write mailings',
    advice: 'Ask an administrator at your organisation to let you write mailings.',
  },
  'engage.stories.manage': {
    title: 'You cannot write stories',
    advice: 'Ask an administrator at your organisation to let you write stories.',
  },
  'engage.page.manage': {
    title: 'You cannot change the public page',
    advice: 'Ask an administrator at your organisation to let you look after the public page.',
  },
  'engage.events.manage': {
    title: 'You cannot make events',
    advice: 'Ask an administrator at your organisation to let you make events.',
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

const sections = [
  { to: ENGAGE_PATH, label: 'Mailings' },
  { to: EVENTS_PATH, label: 'Events' },
  { to: STORIES_PATH, label: 'Stories' },
  { to: TEMPLATES_PATH, label: 'Templates' },
  { to: MAILING_SERVICE_PATH, label: 'Mailing service' },
];

/** The way between Communications' own pages, under the title of each. */
export function EngageSections() {
  const read = useCan('engage.mailings.read');
  const page = useCan('engage.page.manage');
  return (
    <SectionTabs
      label="Communications sections"
      sections={[
        ...(read ? sections : []),
        ...(page ? [{ to: PUBLIC_PAGE_PATH, label: 'Public page' }] : []),
      ]}
    />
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

/** For a value a mailing does not have yet. A screen reader hears the words, not a dash. */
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
  /** What the button does, such as "Send mailing". */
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
  tone = 'primary',
  form,
  onClose,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** What the button does, such as "Record consent". */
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
