// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a grantee has asked to change (#242), on the grant's page: asked on
// the portal's form or written down by a member from a message (ADR 0097),
// with why, where each stands, and the message it came in. A member who
// records decisions decides each one here or under that message. The panel
// shows only once the grantee has asked for something.

import { Button, Link, Panel, Tag, useCan, useLoad } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { VariationRequest, VariationRequestList } from '../../contracts/index.ts';
import { formatMoment } from '../programme/format.ts';
import { useNotice } from '../submissions/adjustments/useNotice.tsx';
import { messagePath } from '../submissions/paths.ts';
import { DecideDialog } from './DecideDialog.tsx';
import { loadVariationAsks } from './loaders.ts';
import { proposalWords, standing } from './words.ts';

/** Who asked and when. A member who wrote it down from a message did not ask for it. */
const askedWords = (request: VariationRequest): string =>
  request.logged
    ? `Asked for in a message. ${request.by ?? 'A colleague'} wrote it down, ${formatMoment(request.requestedAt)}`
    : `Asked by ${request.by ?? 'the grantee'}, ${formatMoment(request.requestedAt)}`;

function Body({
  submissionId,
  initial,
  currency,
  onDecided,
}: {
  submissionId: string;
  initial: VariationRequestList;
  currency: string;
  onDecided: () => void;
}) {
  const [list, setList] = useState(initial);
  const [deciding, setDeciding] = useState<VariationRequest | null>(null);
  const { notice, say, focus } = useNotice();
  const canDecide = useCan('grants.decisions.record');
  return (
    <>
      {notice}
      <ul className="flex flex-col gap-3">
        {list.requests.map((request) => {
          const proposal = proposalWords(request, currency);
          const { text, tone } = standing(request);
          return (
            <li
              key={request.id}
              className="flex flex-col items-start gap-1 border-t border-divider pt-3 first:border-t-0 first:pt-0"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">
                  {request.label}
                  {proposal !== null && `: ${proposal}`}
                </span>
                <Tag tone={tone}>{text}</Tag>
              </span>
              <span className="text-sm text-muted">{askedWords(request)}</span>
              {request.details !== '' && (
                <p className="whitespace-pre-line text-body text-ink">{request.details}</p>
              )}
              {request.reply !== null && (
                <p className="whitespace-pre-line text-sm text-muted">
                  Our answer
                  {request.decidedAt === null ? '' : `, ${formatMoment(request.decidedAt)}`}:{' '}
                  {request.reply}
                </p>
              )}
              <span className="flex flex-wrap items-center gap-4 pt-1">
                {request.state === 'waiting' && canDecide && (
                  <Button
                    onClick={() => {
                      setDeciding(request);
                    }}
                  >
                    Decide<span className="sr-only"> on {request.label}</span>
                  </Button>
                )}
                {request.askedIn !== null && (
                  <Link to={messagePath(submissionId, request.askedIn)}>
                    See the message<span className="sr-only"> that asked for {request.label}</span>
                  </Link>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <DecideDialog
        submissionId={submissionId}
        request={deciding}
        currency={currency}
        onClose={() => {
          setDeciding(null);
        }}
        onDecided={({ list: next, said }) => {
          setDeciding(null);
          setList(next);
          say(said);
          focus();
          onDecided();
        }}
      />
    </>
  );
}

/** A grantee's asks to change their grant, once there is one. */
export function VariationAsksPanel({
  submissionId,
  currency,
  onDecided,
}: {
  submissionId: string;
  currency: string;
  /** Called once one is decided, which may have changed the grant. */
  onDecided: () => void;
}) {
  const { state } = useLoad(loadVariationAsks, submissionId);
  if (state.status !== 'ready' || state.value.requests.length === 0) return null;
  return (
    <Panel title="Asks from the grantee">
      <Body
        key={submissionId}
        submissionId={submissionId}
        initial={state.value}
        currency={currency}
        onDecided={onDecided}
      />
    </Panel>
  );
}
