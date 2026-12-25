// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a group asks and says to each other about something in front of it:
// a decision between meetings, or a meeting's papers (ADR 0091). The page
// says so once a comment is in, and moves there, since the form is empty again.

import type { TrusteeProposal } from '@pixel-scientists/governance/contracts';
import {
  Button,
  FormField,
  formatWhen,
  Tag,
  Textarea,
  useLeaveGuard,
  useSubmit,
} from '@pixel-scientists/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Block } from '../apply/parts.tsx';
import { card } from './parts.tsx';

export const COMMENT_SAVED = 'Your comment is there for the group to read.';

type Words = { readonly words: string; readonly count: number };

/** What the page last said it had done. */
export function useSaid() {
  const [said, setSaid] = useState<Words>({ words: '', count: 0 });
  const say = useCallback((words: string) => {
    setSaid(({ count }) => ({ words, count: count + 1 }));
  }, []);
  return { said, say };
}

export function Said({ said }: { said: Words }) {
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (said.count > 0) status.current?.focus();
  }, [said.count]);
  return (
    <p
      ref={status}
      tabIndex={-1}
      role="status"
      className="text-body font-medium text-success outline-none empty:hidden"
    >
      {said.words}
    </p>
  );
}

export function Comments({
  comments,
  open,
  send,
}: {
  comments: TrusteeProposal['comments'];
  /** Whether it still takes any. */
  open: boolean;
  send: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  useLeaveGuard(text !== '');
  const form = useSubmit(['comment'], async () => {
    await send(text);
    setText('');
  });
  if (comments.length === 0 && !open) return null;
  return (
    <Block title="Questions and comments">
      {comments.length > 0 && (
        <ul role="list" className="flex flex-col gap-4">
          {comments.map((comment) => (
            <li key={comment.id} className={card}>
              <p className="flex flex-wrap items-center gap-2 text-body text-muted">
                <span className="font-semibold text-ink">
                  {comment.own ? 'You' : (comment.name ?? 'Name not on record')}
                </span>
                {comment.staff && <Tag tone="neutral">Staff</Tag>}
                <span>{formatWhen(comment.at)}</span>
              </p>
              <p className="max-w-prose whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">
                {comment.text}
              </p>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
          <FormField
            id="comment"
            label="Ask a question or say something"
            hint="Everybody on the group and the staff who run it can read this, with your name."
            error={form.errors[0]?.message}
          >
            <Textarea
              rows={3}
              value={text}
              onChange={(event) => {
                setText(event.currentTarget.value);
              }}
            />
          </FormField>
          <div>
            <Button
              type="submit"
              className="w-full sm:w-auto"
              aria-disabled={form.pending || undefined}
            >
              Send it to the group
            </Button>
          </div>
        </form>
      )}
    </Block>
  );
}
