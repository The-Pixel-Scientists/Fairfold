// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Applying for one volunteering role. A role with a form asks its questions
// first, and the application follows by itself once they are sent. If only
// the second half fails, the answers are safe: the page then asks for one
// more press and never for the answers again.

import { loadSignedInForm } from '@pixel-scientists/forms/portal';
import { applyToVolunteer, getApplyState } from '@pixel-scientists/volunteers/contracts';
import type { ApplyState } from '@pixel-scientists/volunteers/contracts';
import {
  Breadcrumbs,
  Button,
  ErrorSummary,
  FormField,
  Link,
  LoadingState,
  Textarea,
  buttonClassName,
  useNavigate,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import { Suspense, lazy, useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { SubmitButton } from '../auth/fields.tsx';
import { PortalFormsHost } from '../forms/host.tsx';
import { PageColumn, PageIntro } from '../PageColumn.tsx';
import { savedPath } from '../party/Saved.tsx';
import { useDraft } from '../party/drafts.ts';
import { useRead } from '../party/useRead.ts';
import { VOLUNTEERING_PATH, VOLUNTEER_ROLES_PATH, volunteerRolePath } from '../paths.ts';
import { VolunteerPage, VolunteerScreen, reasonOf, startCrumb } from './parts.tsx';

const FormView = lazy(async () => ({ default: (await loadSignedInForm()).SignedInFormView }));

const TITLE = 'Apply to volunteer';
const SENT = savedPath(VOLUNTEERING_PATH, 'volunteer-applied');

/** A role with no form: say why, and apply. */
function MessageForm({ role }: { role: ApplyState }) {
  const navigate = useNavigate();
  const draft = useDraft(`volunteer-apply:${role.id}`, '');
  const form = useSubmit(['message'], async () => {
    await callApi(applyToVolunteer, {
      params: { roleId: role.id },
      body: { message: draft.values },
    });
    draft.discard();
    navigate(SENT);
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="message"
        label="Why would you like to help? (optional)"
        hint="Tell us anything useful, such as when you are free or what you have done before."
        error={form.errorFor('message')}
      >
        <Textarea
          rows={6}
          maxLength={2000}
          value={draft.values}
          onChange={(event) => {
            draft.change(event.currentTarget.value);
          }}
        />
      </FormField>
      <SubmitButton pending={form.pending} label="Send application" pendingLabel="Sending…" />
    </form>
  );
}

/** A role with a form: its questions, then the application. */
function QuestionsFirst({ role, formId }: { role: ApplyState; formId: string }) {
  const navigate = useNavigate();
  const [step, setStep] = useState<'questions' | 'sending' | 'answered'>(
    role.answered ? 'answered' : 'questions',
  );
  const [problem, setProblem] = useState<string | null>(null);

  async function send() {
    setStep('sending');
    setProblem(null);
    try {
      await callApi(applyToVolunteer, { params: { roleId: role.id }, body: { message: '' } });
      navigate(SENT);
    } catch (error) {
      setProblem(reasonOf(error));
      setStep('answered');
    }
  }

  if (step === 'questions') {
    return (
      <PortalFormsHost>
        <Suspense fallback={<LoadingState label="Loading the questions" />}>
          <FormView formId={formId} onSent={() => void send()} />
        </Suspense>
      </PortalFormsHost>
    );
  }
  return (
    <>
      <PageIntro title="Send your application">
        <p>
          We have your answers to the questions for {role.title}. Send them as your application.
        </p>
      </PageIntro>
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

function Apply() {
  const { roleId = '' } = useParams();
  const readState = useCallback(() => callApi(getApplyState, { params: { roleId } }), [roleId]);
  const { read, retry } = useRead(readState);
  const role = read.status === 'ready' ? read.data : null;
  // A form brings its own heading, so the page's own is left out while it shows.
  if (role?.already === false && role.formId !== null) {
    return (
      <PageColumn>
        <Breadcrumbs
          items={[
            startCrumb,
            { label: 'Volunteer', to: VOLUNTEER_ROLES_PATH },
            { label: role.title, to: volunteerRolePath(role.id) },
            { label: 'Apply' },
          ]}
        />
        <QuestionsFirst role={role} formId={role.formId} />
      </PageColumn>
    );
  }
  return (
    <VolunteerPage
      title={role === null ? TITLE : `Apply: ${role.title}`}
      read={read}
      retry={retry}
      missing={{
        text: 'This role is not taking applications any more.',
        to: VOLUNTEER_ROLES_PATH,
        link: 'See open roles',
      }}
    >
      {(state) =>
        state.already ? (
          <>
            <p className="max-w-prose text-lg text-ink">
              You have already applied for this role, or you volunteer in it.
            </p>
            <div>
              <Link
                to={VOLUNTEERING_PATH}
                className={buttonClassName('primary', 'w-full sm:w-auto')}
              >
                See where you stand
              </Link>
            </div>
          </>
        ) : (
          <MessageForm role={state} />
        )
      }
    </VolunteerPage>
  );
}

export default function ApplyPage() {
  return (
    <VolunteerScreen>
      <Apply />
    </VolunteerScreen>
  );
}
