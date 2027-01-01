// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The parts connect's screens share: a dialog around a form, a confirmation
// before something that cannot be undone, and the step-up prompt every
// change here needs.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { stepUp } from '@pixel-scientists/domain/auth';
import {
  asProblem,
  confirmedSession,
  Button,
  Dialog,
  ErrorSummary,
  StepUpDialog,
  useSession,
  useSubmit,
} from '@pixel-scientists/ui';
import type { ButtonVariant } from '@pixel-scientists/ui';
import { hasChanged, useOpened } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

/** What the API says when an action needs a recent sign-in. It has no code of its own to match. */
const STEP_UP_NEEDED = 'Confirm it is you again, then try again.';
const STEP_UP_FAILED = 'Your password or code is not right. Check them and try again.';
const UNEXPECTED = 'Something went wrong. Try again.';

const needsStepUp = (error: unknown): boolean =>
  error instanceof ProblemError && error.status === 403 && error.detail === STEP_UP_NEEDED;

export interface StepUp {
  /**
   * Runs the action. If the API says it needs a recent sign-in, asks first
   * and runs it once more. Gives `null` when the person cancels instead.
   */
  run: <T>(action: () => Promise<T>) => Promise<T | null>;
  /** Put this in the page. */
  dialog: ReactNode;
}

export function useStepUp(): StepUp {
  const { setSession } = useSession();
  const [answer, setAnswer] = useState<((confirmed: boolean) => void) | null>(null);
  const confirmed = useRef(false);

  const ask = () =>
    new Promise<boolean>((resolve) => {
      confirmed.current = false;
      setAnswer(() => resolve);
    });

  async function run<T>(action: () => Promise<T>): Promise<T | null> {
    try {
      return await action();
    } catch (error) {
      if (!needsStepUp(error)) throw error;
    }
    return (await ask()) ? action() : null;
  }

  const dialog = (
    <StepUpDialog
      open={answer !== null}
      onOpenChange={(open) => {
        if (open) return;
        answer?.(confirmed.current);
        setAnswer(null);
      }}
      onConfirm={async (reply) => {
        setSession(
          await confirmedSession(reply, async (credentials) => {
            try {
              return await call(stepUp, { body: credentials });
            } catch (error) {
              if (error instanceof ProblemError && (error.status === 401 || error.status === 403)) {
                throw new ProblemError(error.status, STEP_UP_FAILED);
              }
              throw error;
            }
          }),
        );
        confirmed.current = true;
      }}
    />
  );

  return { run, dialog };
}

interface FormProps {
  fields: readonly string[];
  submit: string;
  variant: ButtonVariant;
  /** What the form changes, as it was when the form opened. */
  record?: Parameters<typeof useOpened>[0];
  /**
   * Sends the form. It closes the dialog itself once it has worked. `opened`
   * runs a save of `record` from the copy the form holds (ADR 0089).
   */
  action: (data: FormData, opened: ReturnType<typeof useOpened>) => Promise<void>;
  onClose: () => void;
  children: (errorFor: (field: string) => string | undefined) => ReactNode;
}

function Form({ fields, submit, variant, record, action, onClose, children }: FormProps) {
  const opened = useOpened(record);
  const { onSubmit, pending, errors, errorFor, attempt } = useSubmit(fields, (data) =>
    action(data, opened),
  );
  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={attempt} errors={errors} />
      {children(errorFor)}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant={variant} aria-disabled={pending || undefined}>
          {submit}
        </Button>
      </div>
    </form>
  );
}

export interface ActionDialogProps extends Omit<FormProps, 'variant' | 'children'> {
  open: boolean;
  title: string;
  description?: ReactNode;
  variant?: ButtonVariant;
  children?: FormProps['children'];
}

/**
 * A dialog around a form. It says what the button will do and shows what the
 * server refused in an error summary. With no fields it is a confirmation.
 * The form starts afresh each time it opens.
 */
export function ActionDialog({
  open,
  title,
  description,
  variant = 'primary',
  onClose,
  children = () => null,
  ...form
}: ActionDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title}
      description={description}
    >
      <Form {...form} variant={variant} onClose={onClose}>
        {children}
      </Form>
    </Dialog>
  );
}

/** What a form field holds, or an empty string. */
export const text = (data: FormData, name: string): string => {
  const value = data.get(name);
  return typeof value === 'string' ? value : '';
};

/** A whole number a form field holds; NaN when it holds none, which the contract refuses in words. */
export const wholeNumber = (data: FormData, name: string): number => {
  const value = text(data, name).trim();
  return /^\d{1,6}$/.test(value) ? Number(value) : Number.NaN;
};

/** The strings a form sent under one name. */
export const texts = (data: FormData, name: string): string[] =>
  data.getAll(name).filter((value) => typeof value === 'string');

/** Why an action outside a form failed, in the API's own words. */
export const problemWords = (error: unknown): string => asProblem(error)?.detail ?? UNEXPECTED;

export interface Changes {
  /**
   * Runs a change from a button; says why if it fails, and reads the lists
   * again if it works, or if what they show has changed since.
   */
  act: <T>(action: () => Promise<T>, then?: (value: T) => void) => Promise<void>;
  /** Runs a form's change; a refusal is thrown to the form, and a cancelled step-up leaves it open. */
  send: <T>(action: () => Promise<T>, then?: (value: T) => void) => Promise<void>;
  /** Why the last change from a button failed. */
  failure: string | null;
  /** The step-up prompt. Put it in the page. */
  dialog: ReactNode;
}

/** The two ways a section's changes run, each asking for a recent sign-in when the API wants one. */
export function useChanges(reload: () => void, close: () => void): Changes {
  const stepUp = useStepUp();
  const [failure, setFailure] = useState<string | null>(null);

  async function act<T>(action: () => Promise<T>, then?: (value: T) => void) {
    setFailure(null);
    try {
      const value = await stepUp.run(action);
      if (value === null) return;
      then?.(value);
      reload();
    } catch (error) {
      setFailure(problemWords(error));
      if (hasChanged(error)) reload();
    }
  }

  async function send<T>(action: () => Promise<T>, then?: (value: T) => void) {
    const value = await stepUp.run(action);
    if (value === null) return;
    then?.(value);
    close();
    reload();
  }

  return { act, send, failure, dialog: stepUp.dialog };
}
