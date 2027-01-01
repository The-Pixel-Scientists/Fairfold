// SPDX-License-Identifier: AGPL-3.0-or-later

import { fileTypeLabels } from '@pixel-scientists/domain/files';
import { ConfirmButton, fileSize, Tag, useCan } from '@pixel-scientists/ui';
import { useEffect, useRef } from 'react';

import type {
  EmailedFile,
  HeldEmail,
  StaffConversationDetail,
  StaffConversationMessage,
  VariationRequestList,
} from '../../../contracts/index.ts';
import { formatMoment } from '../../programme/format.ts';
import { MessageChanges } from '../../variation-requests/MessageChanges.tsx';
import { Body } from '../notes/Body.tsx';
import { nameOf } from '../notes/words.ts';
import { messageAnchor } from '../paths.ts';
import { decideHeld, fileHref } from './loaders.ts';
import type { Place } from './loaders.ts';
import { deliveryLines, heldWords, personName, refusalWords } from './words.ts';

function Files({ place, files }: { place: Place; files: readonly EmailedFile[] }) {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Attached" className="flex flex-col gap-1 text-body">
      {files.map(({ name, file, refusal }, index) => (
        <li key={file?.id ?? `${String(index)}-${name}`} className="wrap-break-word">
          {file === null ? (
            <>
              {name}
              <span className="text-sm text-muted">
                {' '}
                {refusal === null ? 'no longer kept' : refusalWords[refusal]}
              </span>
            </>
          ) : (
            <>
              <a href={fileHref(place, file.id)} download>
                {name}
              </a>
              <span className="text-sm text-muted">
                {' '}
                {fileTypeLabels[file.type]}, {fileSize(file.bytes)}
              </span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Who wrote a message, and the way it came. */
function byline(message: StaffConversationMessage): { name: string; how: string } {
  if (message.automatic) return { name: 'Fairfold', how: 'sent automatically' };
  if (message.side === 'staff') return { name: nameOf(message.authorName), how: 'from your team' };
  const { fromAddress, dropped } = message;
  if (dropped !== null) {
    const from = fromAddress === null ? '' : ` from ${fromAddress}`;
    return {
      name: personName(message.authorName),
      how: `by email${from}, sent ${formatMoment(dropped.emailedAt)}, added by ${dropped.by ?? 'a member of your team'}`,
    };
  }
  return {
    name: personName(message.authorName),
    how: fromAddress === null ? 'in the portal' : `by email from ${fromAddress}`,
  };
}

export function Message({
  place,
  message,
  focused,
  changing,
}: {
  place: Place;
  message: StaffConversationMessage;
  /** Just sent from here, or what a link led to, so focus goes to it. */
  focused: boolean;
  /** Set on a grant, where what a grantee writes can lead to a change of it. */
  changing: {
    readonly currency: string;
    readonly onChanged: (list: VariationRequestList, replied: boolean) => void;
  } | null;
}) {
  const element = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) element.current?.focus();
  }, [focused]);
  const { name, how } = byline(message);
  return (
    <li
      ref={element}
      id={messageAnchor(message.id)}
      tabIndex={-1}
      className="flex flex-col gap-2 border-t border-divider py-5 last:pb-0"
    >
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        <span className="text-body font-semibold text-ink">{name}</span>
        <span className="min-w-0 wrap-anywhere">
          {how} · {formatMoment(message.sentAt)}
        </span>
        {message.unread && <Tag tone="info">New</Tag>}
      </p>
      <Body text={message.body} label="the message" />
      <Files place={place} files={message.files} />
      {deliveryLines(message.emailedTo).map(({ status, text }) => (
        <p
          key={status}
          className={status === 'failed' ? 'text-sm text-danger' : 'text-sm text-muted'}
        >
          {text}
        </p>
      ))}
      {changing !== null && message.side === 'applicant' && (
        <MessageChanges
          submissionId={place.submissionId}
          messageId={message.id}
          changes={message.changes}
          {...changing}
        />
      )}
    </li>
  );
}

/** An email that came back and waits for a member to say whether it belongs here. */
export function Held({
  place,
  email,
  onDecided,
}: {
  place: Place;
  email: HeldEmail;
  onDecided: (detail: StaffConversationDetail, said: string) => void;
}) {
  const canDecide = useCan('grants.applications.message');
  const from = email.fromName ?? email.fromAddress;
  const author = email.repliesFor ?? 'the person it was sent to';
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning-soft p-4">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        <span className="text-body font-semibold text-ink">{from}</span>
        <span className="min-w-0 wrap-anywhere">
          {email.fromName === null ? 'by email' : `by email from ${email.fromAddress}`} ·{' '}
          {formatMoment(email.receivedAt)}
        </span>
      </p>
      <p className="text-sm text-ink">{heldWords[email.reason]}</p>
      <Body text={email.body} label="the email" />
      <Files place={place} files={email.files} />
      {canDecide && (
        <div className="flex flex-wrap gap-3">
          <ConfirmButton
            label="Add to the conversation"
            about={`the email from ${from}`}
            title={`Add this as a message from ${author}?`}
            detail={`It was sent to the reply address we gave ${author}. Everyone in the conversation will be able to read it.`}
            submit="Add it"
            tone="primary"
            variant="secondary"
            action={() => decideHeld(place, email.id, 'add')}
            onDone={(detail) => {
              onDecided(detail, 'The email was added');
            }}
          />
          <ConfirmButton
            label="Set aside"
            about={`the email from ${from}`}
            title="Set this email aside?"
            detail="Its words and files are deleted, and this cannot be undone. We keep a note that it came and who set it aside."
            submit="Set it aside"
            action={() => decideHeld(place, email.id, 'discard')}
            onDone={(detail) => {
              onDecided(detail, 'The email was set aside');
            }}
          />
        </div>
      )}
    </li>
  );
}
