// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from 'react';

import { Button } from '../Button.tsx';
import { Dialog } from '../dialog/index.ts';
import { ErrorSummary } from '../ErrorSummary.tsx';
import { FormField, Input } from '../FormField.tsx';
import { formText } from './problems.ts';
import { useSubmit } from './useSubmit.ts';

export interface StepUpCredentials {
  password: string;
  code: string;
}

export interface StepUpDialogProps {
  open: boolean;
  /** Called with false when the person cancels, and after a successful confirmation. */
  onOpenChange: (open: boolean) => void;
  /**
   * Confirms the person with the step-up route, then carries on with what
   * needed it. Throw the API's problem (a `ProblemError`) to show what went
   * wrong in the dialog.
   */
  onConfirm: (credentials: StepUpCredentials) => Promise<void>;
  /**
   * False for an account with no authenticator app, such as an applicant's
   * that has not set one up: the dialog asks for the password alone, and
   * `code` is empty.
   */
  withCode?: boolean;
  /**
   * Given where the person may confirm through their organisation's single
   * sign-on instead of the password: called with the code field as typed
   * (empty without `withCode`), it sends the browser to the provider. Throw
   * an Error to show its message in the dialog.
   */
  onSingleSignOn?: (credentials: { code: string }) => Promise<void>;
}

const FIELDS = ['password', 'code'] as const;

/** The dialog opens over any page, so its field ids must not match the page's own. */
const fieldId = (field: string) => `step-up-${field}`;

function StepUpForm({
  onOpenChange,
  onConfirm,
  withCode = true,
  onSingleSignOn,
}: Omit<StepUpDialogProps, 'open'>) {
  const formRef = useRef<HTMLFormElement>(null);
  const [leaving, setLeaving] = useState(false);
  const [ssoError, setSsoError] = useState<string | null>(null);

  async function startSingleSignOn() {
    if (onSingleSignOn === undefined || leaving) return;
    const typed =
      withCode && formRef.current !== null ? new FormData(formRef.current).get('code') : null;
    const code = typeof typed === 'string' ? typed.trim() : '';
    setSsoError(null);
    setLeaving(true);
    try {
      await onSingleSignOn({ code });
    } catch (error) {
      setSsoError(
        error instanceof Error ? error.message : 'Single sign-on did not start. Try again.',
      );
      setLeaving(false);
    }
  }

  const form = useSubmit(withCode ? FIELDS : (['password'] as const), async (data) => {
    await onConfirm({ password: formText(data, 'password'), code: formText(data, 'code') });
    onOpenChange(false);
  });

  return (
    <form ref={formRef} noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary
        key={form.attempt}
        errors={form.errors.map((error) => ({
          ...error,
          fieldId: fieldId(error.fieldId),
        }))}
      />
      <FormField label="Password" error={form.errorFor('password')} id={fieldId('password')}>
        <Input name="password" type="password" autoComplete="current-password" />
      </FormField>
      {withCode && (
        <FormField
          label="Code from your authenticator app"
          hint="The 6 digits shown in the app."
          error={form.errorFor('code')}
          id={fieldId('code')}
        >
          <Input name="code" inputMode="numeric" autoComplete="one-time-code" spellCheck={false} />
        </FormField>
      )}
      {onSingleSignOn && (
        <div className="flex flex-col gap-2 border-t border-divider pt-4">
          <p className="text-body text-muted">
            {withCode
              ? 'Sign in through your organisation? Enter the code, then confirm through single sign-on instead of your password.'
              : 'Sign in through your organisation? Confirm through single sign-on instead of your password.'}
          </p>
          {ssoError !== null && (
            <p role="alert" className="text-body text-danger">
              {ssoError}
            </p>
          )}
          <div>
            <Button
              aria-disabled={leaving || undefined}
              onClick={() => {
                void startSingleSignOn();
              }}
            >
              Confirm through single sign-on
            </Button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          onClick={() => {
            onOpenChange(false);
          }}
        >
          Cancel
        </Button>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Confirm it is you
        </Button>
      </div>
    </form>
  );
}

/**
 * Asks for the password and, unless `withCode` is false, a code from the
 * authenticator app, for an action
 * that needs a recent sign-in (ADR 0010). A screen opens it when the API says
 * the action needs re-authentication, and carries on in `onConfirm`.
 */
export function StepUpDialog({
  open,
  onOpenChange,
  onConfirm,
  withCode = true,
  onSingleSignOn,
}: StepUpDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Confirm it is you"
      description={
        withCode
          ? 'This action needs a recent check. Enter your password and the current code from your authenticator app.'
          : 'This action needs a recent check. Enter your password.'
      }
    >
      <StepUpForm
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
        withCode={withCode}
        {...(onSingleSignOn === undefined ? {} : { onSingleSignOn })}
      />
    </Dialog>
  );
}
