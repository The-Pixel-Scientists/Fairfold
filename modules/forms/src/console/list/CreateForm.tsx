// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  ErrorSummary,
  FormField,
  Input,
  RadioGroup,
  useNavigate,
  useWording,
} from '@pixel-scientists/ui';
import { useRef, useState } from 'react';
import type { SyntheticEvent } from 'react';

import { formKinds } from '../../contracts/index.ts';
import type { Form, FormKind, FormSettingsInput } from '../../contracts/index.ts';
import { formPath } from '../paths.ts';
import { kindKeys } from '../words.ts';

const TITLE_ID = 'form-title';

/** The kinds that ask something of staff, so each response is followed up unless the settings say otherwise. */
const followedUp: readonly FormKind[] = ['registration', 'enquiry', 'interest'];

/**
 * A new form starts as a draft for people who sign in, who are emailed that
 * their response is in. Everything else is set later, in its settings.
 */
const start = (title: string, kind: FormKind): FormSettingsInput => ({
  title,
  description: '',
  respondents: 'signed_in',
  kind,
  opensAt: null,
  closesAt: null,
  confirmationMessage: '',
  responseLimit: null,
  waitingList: false,
  oneEach: false,
  closedMessage: '',
  sendReceipt: true,
  followUp: followedUp.includes(kind),
});

/** Whether trying the same submission again with its key is safe: the request may not have arrived. */
const mayRetry = (error: unknown): error is ProblemError =>
  error instanceof ProblemError &&
  error.idempotencyKey !== null &&
  (error.status === 0 || error.status >= 500);

export interface CreateFormProps {
  initialTitle?: string;
  /** What the form is for, until the person chooses. */
  initialKind?: FormKind;
  /** Says what the button does: "Create form", "Use this template". */
  submit: string;
  /** Sends the one idempotent create, with the key to reuse when the last try may not have arrived. */
  create: (body: FormSettingsInput, idempotencyKey: string | undefined) => Promise<Form>;
}

/** Asks for a title and what the form is for, creates the form once and opens its builder. */
export function CreateForm({
  initialTitle = '',
  initialKind = 'survey',
  submit,
  create,
}: CreateFormProps) {
  const navigate = useNavigate();
  const word = useWording();
  const [title, setTitle] = useState(initialTitle);
  const [kind, setKind] = useState<FormKind>(initialKind);
  const [problem, setProblem] = useState({ message: '', count: 0 });
  const [busy, setBusy] = useState(false);
  const retrying = useRef<{ title: string; key: string } | null>(null);

  async function onSubmit(event: SyntheticEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem((current) => ({ ...current, message: '' }));
    const key = retrying.current?.title === title ? retrying.current.key : undefined;
    try {
      const form = await create(start(title, kind), key);
      navigate(formPath(form.id));
    } catch (error) {
      retrying.current = mayRetry(error) ? { title, key: error.idempotencyKey ?? '' } : null;
      const found = asProblem(error);
      const message =
        found?.errors[0]?.message ?? found?.detail ?? 'Something went wrong. Try again.';
      setProblem(({ count }) => ({ message, count: count + 1 }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void onSubmit(event)}
      className="flex max-w-xl flex-col gap-4"
    >
      <ErrorSummary
        key={problem.count}
        errors={problem.message === '' ? [] : [{ fieldId: TITLE_ID, message: problem.message }]}
      />
      <FormField
        label="Form title"
        hint="People see this at the top of the form."
        id={TITLE_ID}
        error={problem.message}
      >
        <Input
          name="title"
          value={title}
          maxLength={200}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
      </FormField>
      <RadioGroup
        legend="What is the form for?"
        hint="Application and progress report forms are made with their round, in Programmes."
        name="kind"
        value={kind}
        onValueChange={(value) => {
          setKind(value as FormKind);
        }}
        options={formKinds.map((value) => ({ value, label: word(kindKeys[value]) }))}
      />
      <div>
        <Button type="submit" variant="primary" aria-disabled={busy || undefined}>
          {submit}
        </Button>
      </div>
    </form>
  );
}
