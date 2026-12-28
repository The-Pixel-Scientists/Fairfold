// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Deciding one change a grantee asked for (#242, ADR 0097), from the message
// that asked for it or from the grant. Agreeing can make the change there
// and then, link a variation somebody has already made, or only record the
// answer. A reply goes to the grantee as a message; it may be left out only
// where they asked in a message and not on the portal's form.

import {
  Button,
  Dialog,
  ErrorSummary,
  FormField,
  RadioGroup,
  Select,
  Textarea,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { naming, topField } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { variationRequestMessages } from '../../contracts/index.ts';
import type { Variation, VariationRequest, VariationRequestList } from '../../contracts/index.ts';
import { loadAward } from '../finance/loaders.ts';
import { formatMoment } from '../programme/format.ts';
import { refuse } from '../programme/problems.ts';
import { answerAsk } from './loaders.ts';
import { makeWords, proposalWords } from './words.ts';

export interface Decided {
  readonly list: VariationRequestList;
  /** What to say has happened. */
  readonly said: string;
  /** Whether a reply went to the grantee, as a new message in the conversation. */
  readonly replied: boolean;
}

type How = 'make' | 'link' | 'record';

const BOXES = {
  outcome: 'decide-outcome',
  how: 'decide-how',
  variationId: 'decide-variation',
  reply: 'decide-reply',
} as const;

const boxFor = (field: string): string => {
  const name = topField(field);
  return name in BOXES ? BOXES[name as keyof typeof BOXES] : field;
};

function DecideForm({
  submissionId,
  request,
  variations,
  onClose,
  onDecided,
}: {
  submissionId: string;
  request: VariationRequest;
  variations: readonly Variation[];
  onClose: () => void;
  onDecided: (decided: Decided) => void;
}) {
  const make = makeWords(request);
  const [outcome, setOutcome] = useState<'accepted' | 'declined' | ''>('');
  const [how, setHow] = useState<How>(make === null ? 'record' : 'make');
  const [variationId, setVariationId] = useState('');
  const [reply, setReply] = useState('');
  const agreed = outcome === 'accepted';
  const choices = [
    ...(make === null ? [] : [{ value: 'make', label: make.label, hint: make.hint }]),
    ...(variations.length === 0
      ? []
      : [{ value: 'link', label: 'Link a variation already on the grant' }]),
    {
      value: 'record',
      label: 'Only record that we agree',
      hint: 'Nothing on the grant changes until you change it there.',
    },
  ];

  const form = useSubmit(
    Object.values(BOXES),
    naming(boxFor, async () => {
      const words = reply.trim();
      const linking = agreed && how === 'link';
      refuse([
        ...(outcome === '' ? [{ field: BOXES.outcome, message: 'Choose whether you agree.' }] : []),
        ...(linking && variationId === ''
          ? [{ field: BOXES.variationId, message: 'Choose the variation.' }]
          : []),
        ...(words === '' && !request.logged
          ? [{ field: BOXES.reply, message: variationRequestMessages.reply }]
          : []),
      ]);
      if (outcome === '') return;
      const list = await answerAsk(submissionId, request.id, {
        outcome,
        reply: words === '' ? null : words,
        make: agreed && how === 'make',
        variationId: linking ? variationId : null,
      });
      const answer = !agreed
        ? 'Declined.'
        : how === 'make' && make !== null
          ? make.done
          : 'Agreed.';
      onDecided({
        list,
        said: words === '' ? answer : `${answer} Your reply has been sent.`,
        replied: words !== '',
      });
    }),
  );

  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={form.onSubmit}>
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <RadioGroup
        id={BOXES.outcome}
        name="outcome"
        legend="Your answer"
        value={outcome}
        onValueChange={(value) => {
          setOutcome(value as 'accepted' | 'declined');
        }}
        options={[
          { value: 'accepted', label: 'Agree to it' },
          { value: 'declined', label: 'Decline it' },
        ]}
        error={form.errorFor(BOXES.outcome)}
      />
      {agreed && choices.length > 1 && (
        <RadioGroup
          id={BOXES.how}
          name="how"
          legend="What happens to the grant"
          value={how}
          onValueChange={(value) => {
            setHow(value as How);
          }}
          options={choices}
          error={form.errorFor(BOXES.how)}
        />
      )}
      {agreed && choices.length === 1 && (
        <p className="text-body text-muted">
          Nothing on the grant changes until you change it there.
        </p>
      )}
      {agreed && how === 'link' && (
        <FormField
          id={BOXES.variationId}
          label="The variation"
          error={form.errorFor(BOXES.variationId)}
        >
          <Select
            value={variationId}
            onChange={(event) => {
              setVariationId(event.currentTarget.value);
            }}
          >
            <option value="">Choose a variation</option>
            {variations.map((variation) => (
              <option key={variation.id} value={variation.id}>
                {formatMoment(variation.createdAt)}: {variation.reason.slice(0, 60)}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <FormField
        id={BOXES.reply}
        label="Your reply"
        hint={
          request.logged
            ? 'It goes to the grantee in the conversation they asked in. Leave it empty to answer everything in one message later.'
            : 'The grantee gets this as a message from you, by email.'
        }
        optional={request.logged}
        error={form.errorFor(BOXES.reply)}
      >
        <Textarea
          rows={4}
          value={reply}
          onChange={(event) => {
            setReply(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save the decision
        </Button>
      </div>
    </form>
  );
}

function Loaded({ submissionId, ...props }: Omit<Parameters<typeof DecideForm>[0], 'variations'>) {
  const { state, retry } = useLoad(loadAward, submissionId);
  return (
    <WhenLoaded state={state} label="Loading the grant’s variations" retry={retry}>
      {(award) => (
        <DecideForm submissionId={submissionId} variations={award.variations} {...props} />
      )}
    </WhenLoaded>
  );
}

export function DecideDialog({
  submissionId,
  request,
  currency,
  onClose,
  onDecided,
}: {
  submissionId: string;
  /** The one being decided, or null while none is. */
  request: VariationRequest | null;
  currency: string;
  onClose: () => void;
  onDecided: (decided: Decided) => void;
}) {
  const proposal = request === null ? null : proposalWords(request, currency);
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Decide on this change"
      description={
        request === null
          ? undefined
          : `${request.label}: ${proposal ?? (request.details || 'as they asked in their message')}`
      }
    >
      {request !== null && (
        <Loaded
          key={request.id}
          submissionId={submissionId}
          request={request}
          onClose={onClose}
          onDecided={onDecided}
        />
      )}
    </Dialog>
  );
}
