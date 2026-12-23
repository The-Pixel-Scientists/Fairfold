// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the parts of a vote's page share: the vote as last saved, the one form
// open, and how a change is saved and said.

import { asProblem, Button, Dialog, ErrorSummary, useSubmit } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';
import type { ReactNode } from 'react';

import type { VoteDetail } from '../../contracts/index.ts';
import { naming, topField } from '../programme/problems.ts';

export interface Slips {
  readonly codes: readonly string[];
  readonly batch: string;
}

/** The one form open on the page, so ids and focus never clash. */
export type OpenForm =
  'details' | 'add-option' | `option-${string}` | 'extend' | 'voters' | 'codes' | 'outcome' | null;

export interface PartProps {
  readonly vote: VoteDetail;
  readonly open: OpenForm;
  readonly setOpen: (open: OpenForm) => void;
  /** Whether this member sets votes up, which the API also checks. */
  readonly canManage: boolean;
  /** Takes the vote as it was saved, and says so at the top of the page. */
  readonly onSaved: (vote: VoteDetail, said: string) => void;
  /** Runs a change that has no form of its own. */
  readonly run: (request: Promise<VoteDetail>, said: string) => void;
  /** Reads the vote again after a change that does not answer with it. */
  readonly refresh: (said: string) => Promise<void>;
  /** Whether a change is on its way, so nothing is asked twice. */
  readonly busy: boolean;
  /** Goes up with each save, so a list read on its own is read again. */
  readonly version: number;
  readonly showSlips: (slips: Slips) => void;
}

export const box = (field: string) => `vote-${field}`;

/** useSubmit for a form whose boxes are named by the field of the request each fills. */
export function useVoteForm(fields: readonly string[], save: () => Promise<void>): UseSubmit {
  return useSubmit(
    fields.map(box),
    naming((field) => box(topField(field)), save),
  );
}

export function FormFrame({
  label,
  form,
  submit,
  onCancel,
  children,
}: {
  label: string;
  form: UseSubmit;
  submit: string;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <form
      noValidate
      data-open-form
      aria-label={label}
      onSubmit={form.onSubmit}
      className="flex flex-col gap-4 rounded-lg border border-divider p-4"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {children}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {submit}
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A button for a step that cannot be undone, which asks first. */
export function AskFirst({
  button,
  title,
  children,
  confirm,
  onConfirm,
}: {
  button: string;
  title: string;
  children: ReactNode;
  confirm: string;
  /** Closes the question once it settles, and shows why where it failed. */
  onConfirm: () => Promise<void>;
}) {
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setProblem('');
          setAsking(true);
        }}
      >
        {button}
      </Button>
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title={title}
        description={children}
        actions={
          <>
            <Button
              variant="quiet"
              data-autofocus
              onClick={() => {
                setAsking(false);
              }}
            >
              Go back
            </Button>
            <Button
              variant="primary"
              aria-disabled={pending || undefined}
              onClick={() => {
                if (pending) return;
                setPending(true);
                onConfirm()
                  .then(
                    () => {
                      setAsking(false);
                    },
                    (error: unknown) => {
                      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
                    },
                  )
                  .finally(() => {
                    setPending(false);
                  });
              }}
            >
              {confirm}
            </Button>
          </>
        }
      >
        {problem !== '' && (
          <p role="alert" className="text-body text-danger">
            {problem}
          </p>
        )}
      </Dialog>
    </>
  );
}
