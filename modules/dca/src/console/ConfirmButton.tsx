// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, FormDialog, useSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';

/** A button that asks before it does something hard to put back. */
export function ConfirmButton<T>({
  label,
  about,
  title,
  detail,
  submit,
  tone = 'danger',
  variant = tone === 'danger' ? 'dangerOutline' : 'quiet',
  action,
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
  /** Outlined in red when it takes something away. The solid red is for the question's own button. */
  variant?: 'quiet' | 'secondary' | 'dangerOutline';
  action: () => Promise<T>;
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
  onClose,
  onDone,
}: {
  title: string;
  detail: string;
  submit: string;
  tone: 'primary' | 'danger';
  action: () => Promise<T>;
  onClose: () => void;
  onDone: (value: T) => void;
}) {
  const form = useSubmit([], async () => {
    onDone(await action());
  });
  return (
    <FormDialog
      title={title}
      description={detail}
      submit={submit}
      tone={tone}
      form={form}
      onClose={onClose}
    />
  );
}
