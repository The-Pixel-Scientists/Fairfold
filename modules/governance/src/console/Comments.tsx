// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a group and the staff who run it say to each other about a decision
// between meetings, or about a meeting's papers (ADR 0091).

import {
  Button,
  FormField,
  formatWhen,
  Tag,
  Textarea,
  useLeaveGuard,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import type { GroupComment } from '../contracts/index.ts';
import { Section } from './Page.tsx';
import { personWords } from './words.ts';

export function Comments({
  comments,
  canAnswer,
  send,
}: {
  comments: readonly GroupComment[];
  canAnswer: boolean;
  send: (text: string) => Promise<void>;
}) {
  const timeZone = useTenantTimeZone();
  const [text, setText] = useState('');
  useLeaveGuard(text !== '');
  const form = useSubmit(['comment'], async () => {
    await send(text);
    setText('');
  });
  return (
    <Section title="Questions and comments">
      {comments.length === 0 ? (
        <p className="text-body text-muted">Nobody has asked or said anything yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider rounded-lg border border-divider bg-surface">
          {comments.map((comment) => (
            <li key={comment.id} className="flex flex-col gap-1 p-4">
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
                <span className="font-semibold text-ink">{personWords(comment.name)}</span>
                {comment.staff && <Tag tone="neutral">Staff</Tag>}
                <span>{formatWhen(comment.at, timeZone)}</span>
              </p>
              <p className="max-w-prose whitespace-pre-line break-words text-body text-ink">
                {comment.text}
              </p>
            </li>
          ))}
        </ul>
      )}
      {canAnswer && (
        <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-3">
          <FormField
            id="comment"
            label="Say something to the group"
            hint="Everybody on the group can read this, with your name."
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
            <Button type="submit" aria-disabled={form.pending || undefined}>
              Send to the group
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}
