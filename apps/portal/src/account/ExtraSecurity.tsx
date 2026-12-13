// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  confirmTotpChange,
  countBackupCodes,
  generateBackupCodes,
  removeTotp,
  startTotpChange,
} from '@pixel-scientists/domain/auth';
import {
  AuthenticatorKey,
  BackupCodeList,
  Button,
  Dialog,
  ErrorSummary,
  FormField,
  Input,
  WhenLoaded,
  asProblem,
  formText,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { callApi } from '../api.ts';
import { refused } from '../auth/failures.ts';
import type { StepUp } from './useStepUp.tsx';

export const wrongNewCode =
  'That code is not right. Check the 6 digits in your app, or wait for the next code, then try again.';

/** A part of the account page, with a heading that takes focus after a change. */
function Section({
  id,
  title,
  headingRef,
  children,
}: {
  id: string;
  title: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4">
      <h2 id={id} ref={headingRef} tabIndex={-1} className="text-2xl font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Moves focus to a heading once a step-up dialog that has just closed has
 * left the page, since it gives focus back to a button that may be gone.
 */
function focusWhenSettled(heading: RefObject<HTMLElement | null>) {
  const settle = () => {
    if (document.querySelector('[role="dialog"]') !== null) {
      requestAnimationFrame(settle);
      return;
    }
    setTimeout(() => heading.current?.focus(), 0);
  };
  settle();
}

/** Runs a button's action behind step-up, and shows a refusal in the server's words. */
function useAction(stepUp: StepUp, fieldId: string) {
  const [error, setError] = useState({ message: '', count: 0 });

  async function run<T>(action: () => Promise<T>): Promise<T | null> {
    setError((current) => ({ ...current, message: '' }));
    try {
      return await stepUp.run(action);
    } catch (failure) {
      const message = asProblem(failure)?.detail ?? 'Something went wrong. Try again.';
      setError(({ count }) => ({ message, count: count + 1 }));
      return null;
    }
  }

  const summary = (
    <ErrorSummary
      key={error.count}
      errors={error.message === '' ? [] : [{ fieldId, message: error.message }]}
    />
  );
  return { run, summary };
}

/**
 * Setting up, replacing or removing the authenticator app. Any of these
 * signs the applicant out everywhere, so `onSignedOut` replaces the page.
 */
export function AuthenticatorSection({
  hasApp,
  stepUp,
  onSignedOut,
}: {
  hasApp: boolean;
  stepUp: StepUp;
  onSignedOut: () => void;
}) {
  const [setup, setSetup] = useState<{ key: string; uri: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const action = useAction(stepUp, 'set-up-authenticator');
  const intro = useRef<HTMLHeadingElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const settingUp = useRef(false);
  // The button and the key form swap places: follow focus to whichever appears.
  useEffect(() => {
    const open = setup !== null;
    if (settingUp.current === open) return;
    settingUp.current = open;
    focusWhenSettled(open ? intro : start);
  }, [setup]);
  const form = useSubmit(['code'], async (data) => {
    try {
      const done = await stepUp.run(async () => {
        await callApi(confirmTotpChange, { body: { code: formText(data, 'code') } });
        return true;
      });
      if (done) onSignedOut();
    } catch (error) {
      throw refused(error, wrongNewCode);
    }
  });

  async function begin() {
    const started = await action.run(() => callApi(startTotpChange, {}));
    if (started !== null) setSetup(started);
  }

  async function remove() {
    setRemoving(false);
    const done = await action.run(async () => {
      await callApi(removeTotp, {});
      return true;
    });
    if (done !== null) onSignedOut();
  }

  return (
    <Section id="authenticator" title="Authenticator app">
      <p className="max-w-prose text-body text-ink">
        {hasApp
          ? 'When you sign in, you enter the 6-digit code your authenticator app makes. Replacing or removing it signs you out everywhere.'
          : 'You can ask for a code from an authenticator app each time you sign in, as well as your password. It is optional. Setting it up signs you out everywhere, so you sign in again with a code.'}
      </p>
      {action.summary}
      {setup === null ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button
            id="set-up-authenticator"
            ref={start}
            variant={hasApp ? 'secondary' : 'primary'}
            onClick={() => {
              void begin();
            }}
          >
            {hasApp ? 'Replace authenticator app' : 'Set up an authenticator app'}
          </Button>
          {hasApp && (
            <Button
              variant="quiet"
              onClick={() => {
                setRemoving(true);
              }}
            >
              Remove authenticator app
            </Button>
          )}
        </div>
      ) : (
        <>
          <h3 ref={intro} tabIndex={-1} className="text-lg font-semibold text-ink">
            Add this account to your app
          </h3>
          <p className="max-w-prose text-body">
            Scan the QR code with your authenticator app, or type in the key. Then enter the code
            the app shows.
          </p>
          <AuthenticatorKey secret={setup.key} uri={setup.uri} />
          <form noValidate onSubmit={form.onSubmit} className="flex max-w-md flex-col gap-4">
            <ErrorSummary key={form.attempt} errors={form.errors} />
            <FormField id="code" label="Code from your app" error={form.errorFor('code')}>
              <Input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                spellCheck={false}
              />
            </FormField>
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
                Confirm and sign out
              </Button>
              <Button
                onClick={() => {
                  setSetup(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </>
      )}
      <Dialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove your authenticator app?"
        description="You will be signed out everywhere, and sign in with your password alone from then on."
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setRemoving(false);
              }}
            >
              Keep authenticator app
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                void remove();
              }}
            >
              Remove authenticator app
            </Button>
          </>
        }
      />
    </Section>
  );
}

const loadCount = () => callApi(countBackupCodes, {}).then(({ remaining }) => remaining);

const left = (count: number) =>
  count === 0
    ? 'You have no backup codes left.'
    : `You have ${String(count)} backup ${count === 1 ? 'code' : 'codes'} left.`;

/**
 * Backup codes, for an applicant with an authenticator app. The codes live
 * only in this component's state: never in the address, history, storage or
 * title, and gone once the applicant says they are saved or leaves the page.
 */
export function BackupCodesSection({ stepUp }: { stepUp: StepUp }) {
  const { state, retry } = useLoad(loadCount);
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const action = useAction(stepUp, 'generate-codes');
  const remaining = saved ?? (state.status === 'ready' ? state.value : 0);

  async function generate() {
    const made = await action.run(async () => (await callApi(generateBackupCodes, {})).codes);
    if (made !== null) setCodes(made);
  }

  return (
    <Section id="backup-codes" title="Backup codes" headingRef={heading}>
      <p className="max-w-prose text-body text-ink">
        Backup codes let you sign in if you lose your phone or your authenticator app. Each works
        once. Keep them somewhere safe.
      </p>
      {action.summary}
      <WhenLoaded state={state} label="Loading your backup codes" retry={retry}>
        {() =>
          codes === null ? (
            <>
              <p className="text-body">{left(remaining)}</p>
              <div>
                <Button
                  id="generate-codes"
                  onClick={() => {
                    void generate();
                  }}
                >
                  {remaining === 0 ? 'Make backup codes' : 'Make new backup codes'}
                </Button>
              </div>
            </>
          ) : (
            <BackupCodeList
              codes={codes}
              onDone={() => {
                setCodes(null);
                setSaved(codes.length);
                heading.current?.focus();
              }}
            />
          )
        }
      </WhenLoaded>
    </Section>
  );
}
