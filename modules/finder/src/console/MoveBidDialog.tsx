// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Moves a bid to another stage. What the stage means decides what else is
// asked: the day it was sent, or how it went. Saying how it went can also be
// changed later, in the same boxes.

import { call } from '@pixel-scientists/domain/api';
import { LoadingState, Notice, useLoad, useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { moveBid, setBidResult } from '../contracts/index.ts';
import type { Bid, StageKind } from '../contracts/index.ts';
import { AmountField, amounts, AreaField, DayField, options, SelectField } from './Fields.tsx';
import type { Typed } from './Fields.tsx';
import { loadMoves } from './loaders.ts';
import { FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { gapWords, kindWords, money } from './words.ts';

const OVER: readonly StageKind[] = ['won', 'lost', 'dropped'];

/** The parts of a bid a move needs, so the board can offer one without reading the whole bid. */
type Movable = Pick<
  Bid,
  | 'id'
  | 'title'
  | 'stage'
  | 'currency'
  | 'sentOn'
  | 'expectedOn'
  | 'decidedOn'
  | 'askedMinor'
  | 'awardedMinor'
> &
  Partial<Pick<Bid, 'reason' | 'feedback' | 'learned' | 'gaps' | 'updatedAt'>>;

type Moves = Awaited<ReturnType<typeof loadMoves>>;

function Form({
  bid,
  moves: { stages, reasons },
  resultOnly,
  onClose,
  onSaved,
}: {
  bid: Movable;
  moves: Moves;
  resultOnly: boolean;
  onClose: () => void;
  onSaved: (bid: Bid) => void;
}) {
  const [draft, setDraft] = useState({
    stageId: bid.stage.id,
    sentOn: bid.sentOn,
    expectedOn: bid.expectedOn,
    decidedOn: bid.decidedOn,
    awardedMinor: bid.awardedMinor as Typed,
    reasonId: bid.reason?.id ?? '',
    feedback: bid.feedback ?? '',
    learned: bid.learned ?? '',
  });
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const kind = stages.find(({ id }) => id === draft.stageId)?.kind ?? bid.stage.kind;
  const over = OVER.includes(kind);
  const leaving = bid.stage.kind === 'preparing' && kind !== 'preparing' && kind !== 'dropped';
  const opened = useOpened({ updatedAt: bid.updatedAt ?? null });
  const form = useSubmit(
    [
      'stageId',
      'sentOn',
      'expectedOn',
      'decidedOn',
      'awardedMinor',
      'reasonId',
      'feedback',
      'learned',
    ],
    naming(topField, async () => {
      const result = {
        decidedOn: over ? draft.decidedOn : null,
        ...amounts({ awardedMinor: kind === 'won' ? draft.awardedMinor : null }),
        reasonId: over && draft.reasonId !== '' ? draft.reasonId : null,
        feedback: over ? draft.feedback : '',
        learned: over ? draft.learned : '',
      };
      const params = { bidId: bid.id };
      onSaved(
        await (resultOnly
          ? opened((options) => call(setBidResult, { params, body: result }, options))
          : call(moveBid, {
              params,
              body: {
                stageId: draft.stageId,
                sentOn: kind === 'preparing' ? null : draft.sentOn,
                expectedOn: kind === 'sent' ? draft.expectedOn : null,
                ...result,
              },
            })),
      );
    }),
  );
  const held = bid.reason ?? null;
  const known =
    held === null || reasons.some(({ id }) => id === held.id) ? reasons : [held, ...reasons];
  return (
    <FormDialog
      title={resultOnly ? 'How did it go?' : `Move ${bid.title}`}
      submit={resultOnly ? 'Save result' : 'Move bid'}
      form={form}
      onClose={onClose}
    >
      {!resultOnly && (
        <SelectField
          id="stageId"
          label="Stage"
          hint={kindWords[kind]}
          form={form}
          value={draft.stageId}
          onChange={(stageId) => {
            change({ stageId });
          }}
        >
          {options(stages.some(({ id }) => id === bid.stage.id) ? stages : [bid.stage, ...stages])}
        </SelectField>
      )}
      {leaving && bid.gaps !== undefined && bid.gaps.length > 0 && (
        <Notice tone="warning" title="Not everything is done">
          <ul className="list-disc pl-5">
            {bid.gaps.map((gap) => (
              <li key={gap}>{gapWords[gap]}</li>
            ))}
          </ul>
        </Notice>
      )}
      {!resultOnly && ['sent', 'won', 'lost'].includes(kind) && (
        <DayField
          id="sentOn"
          label="The day it was sent"
          form={form}
          value={draft.sentOn}
          onChange={(sentOn) => {
            change({ sentOn });
          }}
        />
      )}
      {!resultOnly && kind === 'sent' && (
        <DayField
          id="expectedOn"
          label="When the funder says it will answer"
          optional
          form={form}
          value={draft.expectedOn}
          onChange={(expectedOn) => {
            change({ expectedOn });
          }}
        />
      )}
      {over && (
        <>
          <DayField
            id="decidedOn"
            label={kind === 'dropped' ? 'The day you decided' : 'The day you heard'}
            optional={kind === 'dropped'}
            {...(kind === 'dropped' ? { hint: 'Leave it empty for today.' } : {})}
            form={form}
            value={draft.decidedOn}
            onChange={(decidedOn) => {
              change({ decidedOn });
            }}
          />
          {kind === 'won' && (
            <AmountField
              id="awardedMinor"
              label="How much was awarded"
              form={form}
              currency={bid.currency}
              value={draft.awardedMinor}
              onChange={(awardedMinor) => {
                change({ awardedMinor });
              }}
            />
          )}
          {kind === 'won' &&
            bid.askedMinor !== null &&
            typeof draft.awardedMinor === 'number' &&
            draft.awardedMinor > bid.askedMinor && (
              <Notice tone="warning" title="This is more than you asked for">
                <p>
                  You asked for {money(bid.askedMinor, bid.currency)} and have entered{' '}
                  {money(draft.awardedMinor, bid.currency)}. Check the amount before you save it.
                </p>
              </Notice>
            )}
          <SelectField
            id="reasonId"
            label="The main reason"
            optional
            form={form}
            value={draft.reasonId}
            onChange={(reasonId) => {
              change({ reasonId });
            }}
          >
            <option value="">Not known</option>
            {options(known)}
          </SelectField>
          <AreaField
            id="feedback"
            label="What the funder said"
            hint="Leave out anything that says who a person is."
            optional
            form={form}
            value={draft.feedback}
            onChange={(feedback) => {
              change({ feedback });
            }}
          />
          <AreaField
            id="learned"
            label="What to do again, or differently"
            optional
            form={form}
            value={draft.learned}
            onChange={(learned) => {
              change({ learned });
            }}
          />
        </>
      )}
    </FormDialog>
  );
}

export function MoveBidDialog({
  resultOnly = false,
  ...rest
}: {
  bid: Movable;
  /** Only how it went, for a bid that is over already. */
  resultOnly?: boolean;
  onClose: () => void;
  onSaved: (bid: Bid) => void;
}) {
  const { state } = useLoad(loadMoves);
  if (state.status === 'failed') {
    return <p role="alert">{state.message}</p>;
  }
  if (state.status === 'loading') return <LoadingState label="Loading stages" />;
  return <Form {...rest} resultOnly={resultOnly} moves={state.value} />;
}
