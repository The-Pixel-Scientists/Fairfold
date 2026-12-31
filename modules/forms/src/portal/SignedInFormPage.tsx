// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form for people who sign in. The draft is saved on the server as the
// person answers, and the person is the session's, never named in a request.
// Each save says which saved draft it was based on, so a form left open on two
// devices never loses the answers of one to the other without asking.

import { ProblemError, staleProblem } from '@pixel-scientists/domain/api';
import type { CallResult } from '@pixel-scientists/domain/api';
import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import { LoadingState, NotFoundPage, Notice, useParams } from '@pixel-scientists/ui';
import { useCallback, useRef, useState } from 'react';

import {
  getMyFormDraft,
  getPortalForm,
  saveMyFormDraft,
  submitMyResponse,
} from '../contracts/index.ts';
import type { PortalAnswersInput } from '../contracts/index.ts';
import { ChooseDraft, differentAnswers } from './ChooseDraft.tsx';
import { FormOver } from './FormOver.tsx';
import { FormRunner } from './FormRunner.tsx';
import { asBody } from './helpers.ts';
import { useFormsHost } from './host.tsx';
import type { KeptDraft } from './host.tsx';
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

/** Which saved draft answers follow, for what the host keeps. */
const basisOf = ({ updatedAt }: Portal[1]) => updatedAt ?? 'never saved';

/** Whether the draft has been saved from somewhere else since the answers sent were based on it. */
const savedElsewhere = (error: unknown): error is ProblemError =>
  error instanceof ProblemError && error.type === staleProblem.type;

/**
 * The form with the person's draft. When the draft has been saved from
 * somewhere else since this page read it, nothing more is saved here until
 * they have seen both and chosen.
 */
function SignedInForm(props: SignedInFormProps) {
  const { formId, form, formVersionId, definition } = props;
  const { call, useDraft } = useFormsHost();
  const [draft, setDraft] = useState(props.draft);
  // A draft started on an earlier version keeps the answers the form still asks.
  const known = (answers: Answers) => keepKnown(definition, answers).kept;
  const saved = known(draft.answers);
  const kept = useDraft<Answers>(`form:${formId}`, saved, basisOf(draft));
  const [choosing, setChoosing] = useState(
    () => kept.moved && differentAnswers(definition, kept.values, saved).size > 0,
  );
  const [chosen, setChosen] = useState<{ count: number; restored: boolean } | null>(null);
  /** When the draft on the server was last saved, as far as this page knows. */
  const basedOn = useRef(draft.updatedAt);
  /** Why nothing is saved while the page asks which answers to keep. */
  const blocked = useRef<ProblemError>(undefined);

  /**
   * Sends answers based on the draft this page knows. If there is a newer one
   * that says something else, asks which to keep. One that says the same is
   * this page's own save, whose answer never arrived, so the request goes again.
   */
  async function based<T>(
    answers: Answers,
    request: (body: PortalAnswersInput) => Promise<T>,
  ): Promise<T> {
    const body = () => ({ formVersionId, answers: asBody(answers), basedOn: basedOn.current });
    try {
      return await request(body());
    } catch (error) {
      if (!savedElsewhere(error)) throw error;
      const now = await call(getMyFormDraft, { params: { formId } });
      if (differentAnswers(definition, answers, known(now.answers)).size === 0) {
        basedOn.current = now.updatedAt;
        return request(body());
      }
      blocked.current = error;
      setDraft(now);
      setChoosing(true);
      throw error;
    }
  }

  if (choosing) {
    return (
      <ChooseDraft
        title={form.title}
        definition={definition}
        saved={saved}
        typed={kept.values}
        onChoose={(choice) => {
          basedOn.current = draft.updatedAt;
          blocked.current = undefined;
          if (choice === 'saved') {
            kept.change(saved);
            kept.discard();
          }
          kept.follow(basisOf(draft));
          setChosen((before) => ({
            count: (before?.count ?? 0) + 1,
            restored: choice === 'typed',
          }));
          setChoosing(false);
        }}
      />
    );
  }
  return (
    <SignedInAnswers
      key={chosen?.count ?? 0}
      {...props}
      kept={chosen === null ? kept : { ...kept, restored: chosen.restored }}
      saved={{
        answers: saved,
        at: draft.updatedAt === null ? null : new Date(draft.updatedAt),
      }}
      save={async (answers) => {
        if (blocked.current !== undefined) throw blocked.current;
        const now = await based(answers, (body) =>
          call(saveMyFormDraft, { params: { formId }, body }),
        );
        basedOn.current = now.updatedAt;
        kept.follow(basisOf(now));
      }}
      send={(answers, key) =>
        based(answers, (body) =>
          call(
            submitMyResponse,
            { params: { formId }, body },
            key === undefined ? {} : { idempotencyKey: key },
          ),
        )
      }
    />
  );
}

function SignedInAnswers({
  form,
  definition,
  kept,
  saved,
  save,
  send,
  reload,
  onFormOver,
  onSent,
}: Omit<SignedInFormProps, 'draft'> & {
  kept: KeptDraft<Answers>;
  saved: { answers: Answers; at: Date | null };
  save: (answers: Answers) => Promise<void>;
  send: (
    answers: Answers,
    idempotencyKey: string | undefined,
  ) => Promise<CallResult<typeof submitMyResponse>>;
}) {
  const key = useRef<string>(undefined);
  const store = useAutosave({ definition, kept, saved, save });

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
          const receipt = await send(answers, key.current);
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
