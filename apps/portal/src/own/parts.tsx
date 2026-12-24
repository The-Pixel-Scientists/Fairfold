// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the pages someone has of their own share, whichever tool they belong
// to: a change made one at a time with what it did or why it failed said
// aloud, and a question before something that cannot be taken back.

import { ProblemError } from '@pixel-scientists/domain/api';
import { messages } from '@pixel-scientists/domain/platform';
import { Button, Dialog } from '@pixel-scientists/ui';
import type { BreadcrumbItem } from '@pixel-scientists/ui';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { Screen } from '../auth/Screen.tsx';
import { HOME_PATH } from '../paths.ts';

export const startCrumb: BreadcrumbItem = { label: 'Start page', to: HOME_PATH };
/** A page for someone signed in as themselves, not as a member of staff. */
export function OwnScreen({ children }: { children: ReactNode }) {
  return <Screen kind="applicant">{children}</Screen>;
}

export const reasonOf = (error: unknown): string =>
  error instanceof ProblemError && error.status >= 400 && error.status < 500
    ? (error.errors[0]?.message ?? error.detail)
    : 'We could not do that. Check your connection and try again.';

export interface Change<T> {
  /** What the page shows now: what was read, then what each change answered. */
  data: T;
  pending: boolean;
  /** The last thing done, or why the last one failed. Render it once, with `Said`. */
  said: Readonly<{ tone: 'done' | 'failed'; text: string }> | null;
  /** Makes one change. Answers whether it was made. */
  run: (change: () => Promise<T>, done: string) => Promise<boolean>;
}

/** Changes made in place on a page whose every change answers with the page's new content. */
export function useChange<T>(first: T): Change<T> {
  const [data, setData] = useState(first);
  const [pending, setPending] = useState(false);
  const [said, setSaid] = useState<Change<T>['said']>(null);
  return {
    data,
    pending,
    said,
    async run(change, done) {
      if (pending) return false;
      setPending(true);
      setSaid(null);
      try {
        setData(await change());
        setSaid({ tone: 'done', text: done });
        return true;
      } catch (error) {
        setSaid({ tone: 'failed', text: reasonOf(error) });
        return false;
      } finally {
        setPending(false);
      }
    },
  };
}

/** The outcome of the last change, read out when it changes. */
export function Said({ said }: { said: Change<unknown>['said'] }) {
  return (
    <>
      <p
        role="status"
        className="rounded-md border border-divider bg-success-soft p-4 text-body font-medium text-ink empty:hidden"
      >
        {said?.tone === 'done' ? said.text : ''}
      </p>
      {said?.tone === 'failed' && (
        <p role="alert" className="text-body font-medium text-danger">
          {said.text}
        </p>
      )}
    </>
  );
}

/** A button that asks first. `action` answers whether it worked; the dialog closes either way, and the page says what happened. */
export function AskFirst({
  label,
  about,
  title,
  description,
  confirm,
  keep,
  tone = 'danger',
  pending,
  action,
}: {
  label: string;
  /** What the button is about, for someone who hears it out of its place. */
  about: string;
  title: string;
  description: string;
  confirm: string;
  /** The way out, such as "Keep my place". */
  keep: string;
  tone?: 'primary' | 'danger';
  pending: boolean;
  action: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        className="w-full sm:w-auto"
        onClick={() => {
          setOpen(true);
        }}
      >
        {label} <span className="sr-only">{about}</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
        title={title}
        description={description}
        actions={
          <>
            <Button
              variant={tone}
              aria-disabled={pending || undefined}
              onClick={() => {
                void action().then(() => {
                  setOpen(false);
                });
              }}
            >
              {confirm}
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                setOpen(false);
              }}
            >
              {keep}
            </Button>
          </>
        }
      />
    </>
  );
}

/** What a form finds wrong before it asks the API, said beside the box it is about. */
export function refuseFields(errors: readonly Readonly<{ field: string; message: string }>[]) {
  if (errors.length > 0) {
    throw new ProblemError(400, messages.fixFields, { errors: [...errors] });
  }
}

/** Runs a form's action, and renames the fields a refusal names, by their path in the request, to the ids of their boxes. */
export function naming(rename: (field: string) => string, action: () => Promise<void>) {
  return async () => {
    try {
      await action();
    } catch (error) {
      if (!(error instanceof ProblemError) || error.errors.length === 0) throw error;
      throw new ProblemError(error.status, error.detail, {
        ...(error.requestId === null ? {} : { requestId: error.requestId }),
        errors: error.errors.map(({ field, message }) => ({ field: rename(field), message })),
      });
    }
  };
}

/** A card in a list, such as of roles, jobs, shifts or claims. */
export function Card({ children }: { children: ReactNode }) {
  return (
    <li className="flex flex-col gap-4 rounded-lg border border-divider bg-surface p-5 shadow-(--shadow-raised) sm:p-6">
      {children}
    </li>
  );
}

/** Where something of theirs stands, in the organisation's own words, which can run to a few lines. */
export function Standing({ words }: { words: string }) {
  return (
    <p className="max-w-prose border-l-4 border-accent pl-3 text-body font-medium text-ink [overflow-wrap:anywhere]">
      {words}
    </p>
  );
}

export interface Fact {
  term: string;
  words: string;
}

/** Short facts, each under what it is. Lay them out with `className`. */
export function Facts({ facts, className }: { facts: readonly Fact[]; className: string }) {
  if (facts.length === 0) return null;
  return (
    <dl className={className}>
      {facts.map(({ term, words }) => (
        <div key={term} className="flex flex-col gap-0.5">
          <dt className="text-sm font-medium text-muted">{term}</dt>
          <dd className="text-body text-ink [overflow-wrap:anywhere]">{words}</dd>
        </div>
      ))}
    </dl>
  );
}
