// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Under a grantee's message: the changes it asked for, each with where it
// stands, and the way to write down more (ADR 0097).

import {
  Button,
  ConfirmButton,
  Link,
  Tag,
  useAnnounce,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import { variationRequestMessages } from '../../contracts/index.ts';
import type { VariationRequest, VariationRequestList } from '../../contracts/index.ts';
import { submissionPath } from '../submissions/paths.ts';
import { ChangeForm } from './ChangeForm.tsx';
import { DecideDialog } from './DecideDialog.tsx';
import { loadChangeOptions, takeBack } from './loaders.ts';
import { proposalWords, standing } from './words.ts';

function Row({
  submissionId,
  request,
  currency,
  mayDecide,
  onDecide,
  onTakenBack,
}: {
  submissionId: string;
  request: VariationRequest;
  currency: string;
  mayDecide: boolean;
  onDecide: () => void;
  onTakenBack: (list: VariationRequestList) => void;
}) {
  const { text, tone } = standing(request);
  // The portal's form puts the grantee's own words in the message above, so they are not said twice.
  const words = [proposalWords(request, currency), request.logged ? request.details : '']
    .filter((part) => part !== null && part !== '')
    .join('. ');
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border border-divider px-4 py-3">
      <span className="min-w-0 flex-1 basis-56 text-body text-ink wrap-break-word">
        <strong className="font-semibold">
          {request.label}
          {words !== '' && ':'}
        </strong>{' '}
        {words}
      </span>
      <span className="flex flex-wrap items-center gap-3">
        {request.change?.kind === 'variation' && request.change.state === 'waiting' ? (
          <Link to={`${submissionPath(submissionId)}#finance`}>
            <Tag tone={tone}>{text}</Tag>
          </Link>
        ) : (
          <Tag tone={tone}>{text}</Tag>
        )}
        {request.state === 'waiting' && mayDecide && (
          <>
            {request.logged && (
              <ConfirmButton
                label="Take out"
                about={request.label}
                title="Take out this change?"
                detail="Use this if it was written down by mistake. The grantee is not told."
                submit="Take it out"
                action={() => takeBack(submissionId, request.id)}
                onDone={onTakenBack}
              />
            )}
            <Button onClick={onDecide}>
              Decide<span className="sr-only"> on {request.label}</span>
            </Button>
          </>
        )}
      </span>
    </li>
  );
}

function Writing({ submissionId, ...props }: Omit<Parameters<typeof ChangeForm>[0], 'options'>) {
  const { state, retry } = useLoad(loadChangeOptions, submissionId);
  return (
    <WhenLoaded state={state} label="Loading what can change" retry={retry}>
      {(options) =>
        options.open && options.kinds.length > 0 ? (
          <ChangeForm submissionId={submissionId} options={options} {...props} />
        ) : (
          <div className="flex flex-col items-start gap-3 rounded-lg border border-divider p-4">
            <p className="text-body text-ink">
              {options.open
                ? 'Your organisation has switched off every kind of change.'
                : variationRequestMessages.notOpen}
            </p>
            <Button onClick={props.onCancel}>Close</Button>
          </div>
        )
      }
    </WhenLoaded>
  );
}

export function MessageChanges({
  submissionId,
  messageId,
  changes,
  currency,
  onChanged,
}: {
  submissionId: string;
  messageId: string;
  changes: readonly VariationRequest[];
  currency: string;
  /** Takes the grant's asks as they are now, and whether a reply joined the conversation. */
  onChanged: (list: VariationRequestList, replied: boolean) => void;
}) {
  const mayDecide = useCan('grants.decisions.record');
  const [writing, setWriting] = useState(false);
  const [deciding, setDeciding] = useState<VariationRequest | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const announce = useAnnounce();
  // What had focus is about to go, so it moves to what is left. The move waits
  // until that is on the page, and then a tick more, since a dialog that has
  // closed puts focus back on the button that opened it.
  const next = useRef<'button' | 'list' | null>(null);
  useEffect(() => {
    const target = next.current === 'button' ? button.current : list.current;
    if (next.current === null || target === null) return;
    next.current = null;
    setTimeout(() => {
      target.focus();
    }, 0);
  });
  const goTo = (place: 'button' | 'list') => {
    next.current = place;
  };

  if (changes.length === 0 && !mayDecide) return null;
  return (
    <div className="flex flex-col gap-3 pt-1">
      {changes.length > 0 && (
        <ul
          ref={list}
          tabIndex={-1}
          aria-label="Changes asked for in this message"
          className="flex flex-col gap-2"
        >
          {/* The order they were written down in, so the list reads as the form did. */}
          {changes.map((request) => (
            <Row
              key={request.id}
              submissionId={submissionId}
              request={request}
              currency={currency}
              mayDecide={mayDecide}
              onDecide={() => {
                setDeciding(request);
              }}
              onTakenBack={(next) => {
                onChanged(next, false);
                announce('The change was taken out');
                goTo(changes.length > 1 ? 'list' : 'button');
              }}
            />
          ))}
        </ul>
      )}
      {mayDecide &&
        (writing ? (
          <Writing
            submissionId={submissionId}
            messageId={messageId}
            already={changes.length}
            onSaved={(next, count) => {
              onChanged(next, false);
              setWriting(false);
              announce(
                count === 1 ? 'The change was saved' : `${String(count)} changes were saved`,
              );
              goTo('list');
            }}
            onCancel={() => {
              setWriting(false);
              goTo('button');
            }}
          />
        ) : (
          <div>
            <Button
              ref={button}
              onClick={() => {
                setWriting(true);
              }}
            >
              Make a change
            </Button>
          </div>
        ))}
      <DecideDialog
        submissionId={submissionId}
        request={deciding}
        currency={currency}
        onClose={() => {
          setDeciding(null);
        }}
        onDecided={({ list: next, said, replied }) => {
          setDeciding(null);
          onChanged(next, replied);
          announce(said);
          goTo('list');
        }}
      />
    </div>
  );
}
