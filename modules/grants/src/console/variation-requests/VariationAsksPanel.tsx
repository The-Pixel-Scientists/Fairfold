// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grantee's asks to change their grant (#242), on the grant's page: what
// they asked for, why, and where each ask stands. A member who records
// decisions answers one with a reply the grantee reads as a message:
// accepted, linking the variation they made of the award if they made one
// (it goes through approval as any variation does), or declined. The panel
// shows only once the grantee has asked for something.

import { call } from '@pixel-scientists/domain/api';
import { formatMoney, isCurrency } from '@pixel-scientists/domain/platform';
import {
  Button,
  Dialog,
  FormField,
  Panel,
  RadioGroup,
  Select,
  Tag,
  Textarea,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  answerVariationRequest,
  answerVariationRequestSchema,
  listVariationRequests,
  variationRequestKinds,
  variationRequestStates,
} from '../../contracts/index.ts';
import type { Variation, VariationRequest, VariationRequestList } from '../../contracts/index.ts';
import { problemLines } from '../assessment/problems.ts';
import { formatMoment } from '../programme/format.ts';
import { useNotice } from '../submissions/adjustments/useNotice.tsx';

export const loadVariationAsks = (submissionId: string) =>
  call(listVariationRequests, { params: { submissionId } });

const tones: Record<VariationRequest['state'], TagTone> = {
  waiting: 'warning',
  accepted: 'success',
  declined: 'neutral',
  withdrawn: 'neutral',
};

const dayWords = (day: string) =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00Z`),
  );

function proposalOf(request: VariationRequest, currency: string): string | null {
  if (request.proposedEndOn !== null) return `To finish by ${dayWords(request.proposedEndOn)}`;
  if (request.proposedAwardMinor === null) return null;
  return `For an award of ${formatMoney({
    amountMinor: request.proposedAwardMinor,
    currency: isCurrency(currency) ? currency : 'GBP',
  })}`;
}

function AnswerForm({
  submissionId,
  request,
  variations,
  onClose,
  onAnswered,
}: {
  submissionId: string;
  request: VariationRequest;
  variations: readonly Variation[];
  onClose: () => void;
  onAnswered: (list: VariationRequestList) => void;
}) {
  const [outcome, setOutcome] = useState<'accepted' | 'declined' | ''>('');
  const [reply, setReply] = useState('');
  const [variationId, setVariationId] = useState('');
  const [errors, setErrors] = useState<{ outcome?: string; reply?: string }>({});
  const [failure, setFailure] = useState<string[]>([]);
  const [pending, setPending] = useState(false);

  async function send() {
    if (pending) return;
    const checked = answerVariationRequestSchema.safeParse({
      outcome: outcome === '' ? undefined : outcome,
      reply,
      variationId: outcome === 'accepted' && variationId !== '' ? variationId : null,
    });
    if (!checked.success) {
      const found: { outcome?: string; reply?: string } = {};
      for (const issue of checked.error.issues) {
        if (issue.path[0] === 'outcome') found.outcome = 'Choose whether you agree.';
        if (issue.path[0] === 'reply') found.reply = issue.message;
      }
      setErrors(found);
      return;
    }
    setErrors({});
    setPending(true);
    setFailure([]);
    try {
      onAnswered(
        await call(answerVariationRequest, {
          params: { submissionId, requestId: request.id },
          body: checked.data,
        }),
      );
    } catch (problem) {
      setFailure(problemLines(problem));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {failure.length > 0 && (
        <p role="alert" className="font-medium text-danger">
          {failure.join(' ')}
        </p>
      )}
      <RadioGroup
        id="askOutcome"
        name="askOutcome"
        legend="Your answer"
        value={outcome}
        onValueChange={(value) => {
          setOutcome(value as 'accepted' | 'declined');
        }}
        options={[
          { value: 'accepted', label: 'Agree to it', hint: 'Make the change as a variation too.' },
          { value: 'declined', label: 'Decline it' },
        ]}
        error={errors.outcome}
      />
      {outcome === 'accepted' && variations.length > 0 && (
        <FormField
          id="askVariation"
          label="The variation you made for it"
          hint="Optional. It goes through approval as any variation does."
          optional
        >
          <Select
            value={variationId}
            onChange={(event) => {
              setVariationId(event.currentTarget.value);
            }}
          >
            <option value="">None</option>
            {variations.map((variation) => (
              <option key={variation.id} value={variation.id}>
                {formatMoment(variation.createdAt)}: {variation.reason.slice(0, 60)}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <FormField
        id="askReply"
        label="Your reply"
        hint="The grantee reads this as a message from you, and gets an email saying it is there."
        error={errors.reply}
      >
        <Textarea
          rows={5}
          value={reply}
          onChange={(event) => {
            setReply(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          Send the answer
        </Button>
      </div>
    </form>
  );
}

function Body({
  submissionId,
  initial,
  variations,
  currency,
}: {
  submissionId: string;
  initial: VariationRequestList;
  variations: readonly Variation[];
  currency: string;
}) {
  const [list, setList] = useState(initial);
  const [answering, setAnswering] = useState<VariationRequest | null>(null);
  const { notice, say, focus } = useNotice();
  const canAnswer = useCan('grants.decisions.record');
  return (
    <>
      {notice}
      <ul className="flex flex-col gap-3">
        {list.requests.map((request) => {
          const proposal = proposalOf(request, currency);
          return (
            <li
              key={request.id}
              className="flex flex-col items-start gap-1 border-t border-divider pt-3 first:border-t-0 first:pt-0"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">
                  {variationRequestKinds[request.kind].label}
                </span>
                <Tag tone={tones[request.state]}>
                  {request.state === 'waiting'
                    ? 'Waiting for an answer'
                    : variationRequestStates[request.state]}
                </Tag>
              </span>
              <span className="text-sm text-muted">
                Asked by {request.by ?? 'the grantee'}, {formatMoment(request.requestedAt)}
                {proposal === null ? '' : `. ${proposal}`}
              </span>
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
              {request.state === 'waiting' && canAnswer && (
                <Button
                  onClick={() => {
                    setAnswering(request);
                  }}
                >
                  Answer
                  <span className="sr-only">
                    {' '}
                    the ask for {variationRequestKinds[request.kind].label.toLowerCase()}
                  </span>
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <Dialog
        open={answering !== null}
        onOpenChange={(open) => {
          if (!open) setAnswering(null);
        }}
        title="Answer the grantee’s ask"
        description={answering === null ? undefined : variationRequestKinds[answering.kind].label}
      >
        {answering !== null && (
          <AnswerForm
            submissionId={submissionId}
            request={answering}
            variations={variations}
            onClose={() => {
              setAnswering(null);
            }}
            onAnswered={(next) => {
              setAnswering(null);
              setList(next);
              say('Answer sent. The grantee has been told.');
              focus();
            }}
          />
        )}
      </Dialog>
    </>
  );
}

/** A grantee's asks to change their grant, once there is one. */
export function VariationAsksPanel({
  submissionId,
  variations,
  currency,
}: {
  submissionId: string;
  variations: readonly Variation[];
  currency: string;
}) {
  const { state } = useLoad(loadVariationAsks, submissionId);
  if (state.status !== 'ready' || state.value.requests.length === 0) return null;
  return (
    <Panel title="Asks from the grantee">
      <Body
        key={submissionId}
        submissionId={submissionId}
        initial={state.value}
        variations={variations}
        currency={currency}
      />
    </Panel>
  );
}
