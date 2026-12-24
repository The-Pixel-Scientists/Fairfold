// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';

import { useSubmit } from '../auth/useSubmit.ts';
import { Button } from '../Button.tsx';
import { FormDialog } from './FormDialog.tsx';
import type { StepUp } from './useStepUp.tsx';

/** A button that asks before it does something hard to put back. */
export function ConfirmButton<T>({
  label,
  about,
  title,
  detail,
  submit,
  tone = 'danger',
  variant = tone === 'danger' && about === undefined ? 'dangerOutline' : 'quiet',
  action,
  stepUp,
  onDone,
}: {
  label: string;
  /** What it is about, for a screen reader, such as "First workshop". Left out where the label says it all. */
  about?: string;
  /** The question, such as "Take out this milestone?" */
  title: string;
  detail: string;
  submit: string;
  tone?: 'primary' | 'danger';
  /**
   * Outlined in red when it takes something away, except beside one row of
   * many (`about`), where a column of red would shout louder than the page.
   * The solid red is for the question's own button.
   */
  variant?: 'quiet' | 'secondary' | 'dangerOutline';
  action: () => Promise<T>;
  /** Give this where the API asks the person to confirm it is them. Nothing is done if they cancel. */
  stepUp?: StepUp;
  onDone: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant={variant}
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
        {about !== undefined && <span className="sr-only"> {about}</span>}
      </Button>
      {open && (
        <Question
          title={title}
          detail={detail}
          submit={submit}
          tone={tone}
          action={action}
          stepUp={stepUp}
          onClose={() => {
            setOpen(false);
          }}
          onDone={(value) => {
            setOpen(false);
            onDone(value);
          }}
        />
      )}
    </>
  );
}

function Question<T>({
  title,
  detail,
  submit,
  tone,
  action,
  stepUp,
  onClose,
  onDone,
}: {
  title: string;
  detail: string;
  submit: string;
  tone: 'primary' | 'danger';
  action: () => Promise<T>;
  stepUp: StepUp | undefined;
  onClose: () => void;
  onDone: (value: T) => void;
}) {
  const form = useSubmit([], async () => {
    const value = stepUp === undefined ? await action() : await stepUp.run(action);
    if (value !== null) onDone(value);
  });
  return (
    <FormDialog
      title={title}
      description={detail}
      submit={submit}
      tone={tone}
      form={form}
      onClose={onClose}
      paused={stepUp?.asking ?? false}
    />
  );
}
