// SPDX-License-Identifier: AGPL-3.0-or-later

import { Checkbox, FormField, Textarea } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import { refuseFields } from '@pixel-scientists/ui/tool';
import { useId } from 'react';

import { checkMessage, checkSubject, MAX_MESSAGE_LENGTH } from '../notes/words.ts';

/** What someone has written, and whether the email carries it. */
export interface Draft {
  readonly body: string;
  readonly wordsInEmail: boolean;
}

export const emptyDraft: Draft = { body: '', wordsInEmail: true };

/** Refuses what the server would, in the same words, before anything is sent. */
export function checkDraft(draft: Draft, subject?: string): void {
  const problems = [
    { field: 'subject', message: subject === undefined ? null : checkSubject(subject) },
    { field: 'body', message: checkMessage(draft.body) },
  ];
  refuseFields(
    problems.flatMap(({ field, message }) => (message === null ? [] : [{ field, message }])),
  );
}

/** Words for a count that nears the limit, read out politely. */
const NEAR = 0.1;

/** The message itself, and a tick to keep its words out of the email. */
export function MessageFields({
  form,
  label,
  hint,
  rows = 6,
  emailed,
  value,
  onChange,
}: {
  form: Pick<UseSubmit, 'errorFor'>;
  label: string;
  hint: string;
  rows?: number;
  /** Whether anybody it goes to has an address, so there is an email to keep words out of. */
  emailed: boolean;
  value: Draft;
  onChange: (draft: Draft) => void;
}) {
  const aboutTick = useId();
  const left = MAX_MESSAGE_LENGTH - value.body.length;
  return (
    <>
      <div className="flex flex-col gap-1">
        <FormField id="body" label={label} hint={hint} error={form.errorFor('body')}>
          <Textarea
            rows={rows}
            value={value.body}
            onChange={(event) => {
              onChange({ ...value, body: event.currentTarget.value });
            }}
          />
        </FormField>
        <p className="text-sm text-muted">
          {value.body.length} of {MAX_MESSAGE_LENGTH} characters
        </p>
        <p role="status" className="sr-only">
          {left <= MAX_MESSAGE_LENGTH * NEAR ? `${String(Math.max(left, 0))} characters left` : ''}
        </p>
      </div>
      {emailed && (
        <div className="flex flex-col">
          <Checkbox
            label="Keep these words out of the email"
            checked={!value.wordsInEmail}
            aria-describedby={aboutTick}
            onCheckedChange={(ticked) => {
              onChange({ ...value, wordsInEmail: !ticked });
            }}
          />
          <span id={aboutTick} className="pl-8 text-sm text-muted">
            For anything sensitive. The email then says only that a message is waiting in the
            portal, where they sign in to read and answer it.
          </span>
        </div>
      )}
    </>
  );
}
