// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form for people who sign in. The draft is saved on the server as the
// person answers, and the person is the session's, never named in a request.

import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import { LoadingState, NotFoundPage, Notice, useParams } from '@pixel-scientists/ui';
import { useCallback, useRef, useState } from 'react';

import {
  getMyFormDraft,
  getPortalForm,
  saveMyFormDraft,
  submitMyResponse,
} from '../contracts/index.ts';
import { FormOver } from './FormOver.tsx';
import { FormRunner } from './FormRunner.tsx';
import { asBody } from './helpers.ts';
import { useFormsHost } from './host.tsx';
import { LoadFailed } from './LoadFailed.tsx';
import { retryKeyOf } from './problems.ts';
import { keepKnown } from './progress.ts';
import { useAutosave } from './useAutosave.tsx';
import { TabTitle } from './TabTitle.tsx';
import { useLoad } from './useLoad.ts';

type Portal = Awaited<ReturnType<typeof readForm>>;

/** The form and the person's draft, read together. */
function readForm(call: ReturnType<typeof useFormsHost>['call'], formId: string) {
  return Promise.all([
    call(getPortalForm, { params: { formId } }),
    call(getMyFormDraft, { params: { formId } }),
  ]);
}

function SignedInForm({
  formId,
  form,
  formVersionId,
  definition,
  draft,
  reload,
  onFormOver,
  onSent,
}: SignedInFormProps) {
  const { call, useDraft } = useFormsHost();
  const key = useRef<string>(undefined);
  // A draft started on an earlier version keeps the answers the form still asks.
  const saved = keepKnown(definition, draft.answers).kept;
  const kept = useDraft<Answers>(`form:${formId}`, saved);
  const store = useAutosave({
    definition,
    kept,
    saved: { answers: saved, at: draft.updatedAt === null ? null : new Date(draft.updatedAt) },
    save: async (answers) => {
      await call(saveMyFormDraft, {
        params: { formId },
        body: { formVersionId, answers: asBody(answers) },
      });
    },
  });

  return (
    <FormRunner
      title={form.title}
      description={form.description}
      definition={definition}
      store={store}
      notices={
        <>
          {form.waitingList && (
            <Notice tone="info" title="All the places are taken">
              You can still answer to join the waiting list. We will email you if we can give you a
              place.
            </Notice>
          )}
          {/* A job or a role asks for them itself. */}
          {onSent === undefined && (
            <p className="text-body text-muted">
              Your name and email address go with your answers.
            </p>
          )}
        </>
      }
      submit={async (answers) => {
        try {
          const receipt = await call(
            submitMyResponse,
            { params: { formId }, body: { formVersionId, answers: asBody(answers) } },
            key.current === undefined ? {} : { idempotencyKey: key.current },
          );
          key.current = undefined;
          kept.discard();
          onSent?.();
          return {
            message: receipt.confirmationMessage,
            emailed: receipt.emailed,
            waiting: receipt.place === 'waiting',
          };
        } catch (error) {
          key.current = retryKeyOf(error);
          throw error;
        }
      }}
      onFormChanged={reload}
      onFormOver={onFormOver}
    />
  );
}

interface SignedInFormProps {
  formId: string;
  form: Portal[0];
  formVersionId: string;
  definition: FormDefinition;
  draft: Portal[1];
  reload: () => void;
  onFormOver: () => void;
  onSent: (() => void) | undefined;
}

export interface SignedInFormViewProps {
  formId: string;
  /** Called once the answers are sent, for a page where that is one step of several. */
  onSent?: () => void;
  /** Names the form in the title of the browser tab, for a page that is about this form alone. */
  named?: boolean;
}

/** The form itself, for a page of any tool that asks someone to answer one. */
export function SignedInFormView({ formId, onSent, named = false }: SignedInFormViewProps) {
  const { call } = useFormsHost();
  const read = useCallback(() => readForm(call, formId), [call, formId]);
  const { load, retry } = useLoad(read, formId);
  const [late, setLate] = useState(false);

  if (load.status === 'loading') return <LoadingState label="Loading the form" />;
  if (load.status === 'failed') return <LoadFailed retry={retry} />;
  if (load.status === 'missing') return <NotFoundPage />;
  const [form, draft] = load.data;
  const { state, formVersionId, definition } = form;
  const tab = named ? <TabTitle title={form.title} /> : null;
  if (state !== 'open' || formVersionId === null || definition === null) {
    return (
      <>
        {tab}
        <FormOver
          title={form.title}
          state={state === 'open' ? 'closed' : state}
          message={form.closedMessage}
          responseId={form.responseId}
          late={late}
        />
      </>
    );
  }
  return (
    <>
      {tab}
      <SignedInForm
        key={formVersionId}
        formId={formId}
        form={form}
        formVersionId={formVersionId}
        definition={definition}
        draft={draft}
        reload={retry}
        onFormOver={() => {
          setLate(true);
          retry();
        }}
        onSent={onSent}
      />
    </>
  );
}

export default function SignedInFormPage() {
  const { formId = '' } = useParams();
  return <SignedInFormView formId={formId} named />;
}
