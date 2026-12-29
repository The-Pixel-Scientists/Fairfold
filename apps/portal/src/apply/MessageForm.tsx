// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A message to the funder: a reply, or the first of a conversation, which has
// a subject too. What the applicant types lives in this component only: never
// in storage, an address, a page title or a log. Leaving with words typed asks
// first. A press of "Send message" makes one message however often it is
// repeated, because a retry sends the same idempotency key.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGE_SUBJECT_LENGTH,
  messageBodySchema,
  messageSubjectSchema,
} from '@pixel-scientists/domain/notes';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Textarea,
  useLeaveGuard,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

const SUBJECT = 'message-subject';
const BODY = 'message-body';
const limit = () => formatNumber(MAX_MESSAGE_LENGTH);
const tooLong = () =>
  `Your message must be ${limit()} characters or fewer. Shorten it, then send it again.`;
const notSent = 'Your message was not sent. Check your connection and select Send message again.';

interface Check {
  safeParse: (
    value: string,
  ) => { success: true } | { success: false; error: { issues: readonly { message: string }[] } };
}

/** What is wrong with some text, in words, or null when it can be sent. Only a first check: the server decides. */
function wrongWith(schema: Check, text: string): string | null {
  const result = schema.safeParse(text);
  return result.success ? null : (result.error.issues[0]?.message ?? notSent);
}

const checkBody = (text: string): string | null =>
  text.trim().length > MAX_MESSAGE_LENGTH ? tooLong() : wrongWith(messageBodySchema, text);

/** Said aloud, a little at a time, so a screen reader is not interrupted on every key press. */
function lengthNote(length: number): string {
  if (length > MAX_MESSAGE_LENGTH) return 'Your message is too long.';
  const left = MAX_MESSAGE_LENGTH - length;
  if (left <= 100) return 'Fewer than 100 characters left.';
  if (left <= 200) return 'Fewer than 200 characters left.';
  return '';
}

/** Shown under the box as the person types: "You have 9,940 characters left", or how many too many. */
function lengthLeft(length: number): string {
  const difference = Math.abs(MAX_MESSAGE_LENGTH - length);
  const unit = difference === 1 ? 'character' : 'characters';
  return `You have ${formatNumber(difference)} ${unit} ${length > MAX_MESSAGE_LENGTH ? 'too many' : 'left'}`;
}

interface Problems {
  readonly subject?: string;
  readonly body?: string;
}

export function MessageForm({
  label,
  withSubject = false,
  send,
  onSent,
}: {
  /** Names the message box, such as "Reply to the funder". */
  label: string;
  /** Asks for a subject first, for a message that starts a conversation. */
  withSubject?: boolean;
  /** Sends it under `idempotencyKey`; rejects with the API's problem. */
  send: (
    message: { subject: string; body: string },
    options: { idempotencyKey: string },
  ) => Promise<unknown>;
  /** Told once the message has gone, and the form is empty and free to leave. */
  onSent?: () => void;
}) {
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const key = useRef<string | null>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useLeaveGuard(
    text.trim() !== '' || subject.trim() !== '',
    'You have not sent your message. If you leave this page, it is thrown away.',
  );
  useEffect(() => {
    if (!sent) return;
    status.current?.focus();
    onSent?.();
    // Once for each message sent, whichever function the page passes by then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent]);

  async function submit() {
    if (pending) return;
    setAttempt((count) => count + 1);
    setSent(false);
    const wrongSubject = withSubject ? wrongWith(messageSubjectSchema, subject) : null;
    const wrongBody = checkBody(text);
    setProblems({
      ...(wrongSubject !== null && { subject: wrongSubject }),
      ...(wrongBody !== null && { body: wrongBody }),
    });
    if (wrongSubject !== null || wrongBody !== null) return;
    setPending(true);
    key.current ??= crypto.randomUUID();
    try {
      await send({ subject, body: text }, { idempotencyKey: key.current });
      key.current = null;
      setSubject('');
      setText('');
      setSent(true);
    } catch (error) {
      const refused = error instanceof ProblemError && error.status >= 400 && error.status < 500;
      if (refused) key.current = null;
      setProblems({ body: refused ? error.detail : notSent });
    } finally {
      setPending(false);
    }
  }

  const listed = [
    { fieldId: SUBJECT, message: problems.subject },
    { fieldId: BODY, message: problems.body },
  ].flatMap(({ fieldId, message }) => (message === undefined ? [] : [{ fieldId, message }]));

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-4"
    >
      {listed.length > 0 && <ErrorSummary key={attempt} errors={listed} />}
      {withSubject && (
        <FormField
          id={SUBJECT}
          label="Subject"
          hint="A few words on what this is about."
          error={problems.subject}
        >
          <Input
            type="text"
            autoComplete="off"
            maxLength={MAX_MESSAGE_SUBJECT_LENGTH}
            value={subject}
            onChange={(event) => {
              key.current = null;
              setSubject(event.target.value);
            }}
          />
        </FormField>
      )}
      <FormField
        id={BODY}
        label={label}
        hint={`Write up to ${limit()} characters. We do not save your message until you send it.`}
        error={problems.body}
      >
        <Textarea
          rows={6}
          value={text}
          autoComplete="off"
          onChange={(event) => {
            key.current = null;
            setText(event.target.value);
          }}
        />
      </FormField>
      {/* The same words as the count under a form's answer, so one product counts one way. */}
      <p
        className={
          text.length > MAX_MESSAGE_LENGTH
            ? 'text-body font-medium text-danger'
            : 'text-body text-muted'
        }
      >
        {lengthLeft(text.length)}
      </p>
      <p role="status" className="sr-only">
        {lengthNote(text.length)}
      </p>
      <div>
        <Button
          type="submit"
          variant="primary"
          aria-disabled={pending || undefined}
          className="w-full sm:w-auto"
        >
          Send message
        </Button>
      </div>
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className="text-body font-medium text-ink empty:hidden"
      >
        {sent ? 'Message sent' : ''}
      </p>
    </form>
  );
}
