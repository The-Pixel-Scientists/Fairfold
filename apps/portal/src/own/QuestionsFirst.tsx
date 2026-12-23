// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Applying with a form: its questions come first, and the application
// follows by itself once they are sent, or after one last question. If only
// the second half fails, the answers are safe: the page then asks for one
// more press and never for the answers again.

import { loadSignedInForm } from '@pixel-scientists/forms/portal';
import { Button, LoadingState } from '@pixel-scientists/ui';
import { Suspense, lazy, useState } from 'react';
import type { ReactNode } from 'react';

import { PortalFormsHost } from '../forms/host.tsx';
import { PageIntro } from '../PageColumn.tsx';
import { reasonOf } from './parts.tsx';

const FormView = lazy(async () => ({ default: (await loadSignedInForm()).SignedInFormView }));

/** The form's questions, then the application, sent with the answers just given. */
export function QuestionsFirst({
  about,
  formId,
  answered,
  last,
  apply,
}: {
  /** What they are applying for. */
  about: string;
  formId: string;
  /** Whether they have answered already, with answers no application has used. */
  answered: boolean;
  /** Anything still to ask once the form is sent. The application then waits for a press. */
  last?: ReactNode;
  apply: () => Promise<void>;
}) {
  const [step, setStep] = useState<'questions' | 'sending' | 'answered'>(
    answered ? 'answered' : 'questions',
  );
  const [problem, setProblem] = useState<string | null>(null);

  async function send() {
    setStep('sending');
    setProblem(null);
    try {
      await apply();
    } catch (error) {
      setProblem(reasonOf(error));
      setStep('answered');
    }
  }

  if (step === 'questions') {
    return (
      <PortalFormsHost>
        <Suspense fallback={<LoadingState label="Loading the questions" />}>
          <FormView
            formId={formId}
            onSent={() => {
              if (last === undefined) void send();
              else setStep('answered');
            }}
          />
        </Suspense>
      </PortalFormsHost>
    );
  }
  return (
    <>
      <PageIntro title="Send your application">
        <p>We have your answers to the questions for {about}. Send them as your application.</p>
      </PageIntro>
      {last}
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      <div>
        <Button
          variant="primary"
          className="w-full sm:w-auto"
          aria-disabled={step === 'sending' || undefined}
          onClick={() => {
            if (step !== 'sending') void send();
          }}
        >
          {step === 'sending' ? 'Sending…' : 'Send application'}
        </Button>
      </div>
    </>
  );
}
