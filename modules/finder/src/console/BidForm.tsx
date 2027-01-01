// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a bid is for, whom it asks and by when: the same boxes for a new bid
// and an old one. Once a bid has been sent, what it asked for is shown and
// not changed.

import { ErrorSummary, Button, Panel, SummaryList, useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import type { OpenedAt } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import type { Bid, BidInput } from '../contracts/index.ts';
import {
  AmountField,
  amounts,
  AreaField,
  DayField,
  options,
  SelectField,
  TextField,
} from './Fields.tsx';
import type { Typed } from './Fields.tsx';
import type { BidFormChoices } from './loaders.ts';
import { LinkButton } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { money } from './words.ts';

type Draft = Omit<BidInput, 'fundId' | 'askedMinor'> & { fundId: string; askedMinor: Typed };

/** A choice kept on an old bid though it is no longer offered, so saving does not lose it. */
const withHeld = <T extends { id: string }>(items: readonly T[], held: T | null): readonly T[] =>
  held === null || items.some(({ id }) => id === held.id) ? items : [held, ...items];

export function BidForm({
  bid,
  choices,
  start,
  submit,
  cancel,
  save,
}: {
  bid?: Bid;
  choices: BidFormChoices;
  /** What a new bid starts from, such as the fund the link named. */
  start: { funderId: string; fundId: string; ownerId: string };
  submit: string;
  cancel: string;
  save: (body: BidInput, options: OpenedAt) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>({
    title: bid?.title ?? '',
    funderId: bid?.funder.id ?? start.funderId,
    fundId: bid?.fund?.id ?? start.fundId,
    ownerId: bid?.owner.id ?? start.ownerId,
    summary: bid?.summary ?? '',
    currency: bid?.currency ?? choices.currency,
    askedMinor: bid?.askedMinor ?? null,
    startsOn: bid?.startsOn ?? null,
    endsOn: bid?.endsOn ?? null,
    deadlineOn: bid?.deadlineOn ?? null,
    expectedOn: bid?.expectedOn ?? null,
  });
  const change = (part: Partial<Draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const opened = useOpened(bid);
  const form = useSubmit(
    [
      'title',
      'funderId',
      'fundId',
      'ownerId',
      'askedMinor',
      'summary',
      'startsOn',
      'endsOn',
      'deadlineOn',
      'expectedOn',
    ],
    naming(topField, async () => {
      const body = {
        ...draft,
        fundId: draft.fundId === '' ? null : draft.fundId,
        ...amounts({ askedMinor: draft.askedMinor }),
      };
      await opened((options) => save(body, options));
    }),
  );
  const fixed = bid !== undefined && bid.stage.kind !== 'preparing';
  const funders = withHeld(
    choices.funders,
    bid === undefined ? null : { ...bid.funder, funds: bid.fund === null ? [] : [bid.fund] },
  );
  const funds = withHeld(
    funders.find(({ id }) => id === draft.funderId)?.funds ?? [],
    bid !== undefined && bid.funder.id === draft.funderId ? bid.fund : null,
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="What it asks for">
        <TextField
          id="title"
          label="Title"
          hint="What your team will call it, such as A youth club for Brantmoor."
          form={form}
          value={draft.title}
          onChange={(title) => {
            change({ title });
          }}
        />
        {fixed ? (
          <SummaryList
            items={[
              { term: 'Funder', value: bid.funder.name },
              { term: 'Fund', value: bid.fund?.name ?? 'None' },
              {
                term: 'Asks for',
                value: bid.askedMinor === null ? 'Not said' : money(bid.askedMinor, bid.currency),
              },
              { term: 'Why these are fixed', value: 'The funder has them as they were sent.' },
            ]}
          />
        ) : (
          <>
            <SelectField
              id="funderId"
              label="Funder"
              hint="Not here? Add it under Funders first."
              form={form}
              value={draft.funderId}
              onChange={(funderId) => {
                change({ funderId, fundId: '' });
              }}
            >
              <option value="">Choose a funder</option>
              {options(funders)}
            </SelectField>
            <SelectField
              id="fundId"
              label="Fund"
              hint="Leave it if this asks the funder directly."
              optional
              form={form}
              value={draft.fundId}
              onChange={(fundId) => {
                change({ fundId });
              }}
            >
              <option value="">No fund</option>
              {options(funds)}
            </SelectField>
            <AmountField
              id="askedMinor"
              label="How much you are asking for"
              optional
              hint="You need it before the bid can be sent or signed off."
              form={form}
              currency={draft.currency}
              value={draft.askedMinor}
              onChange={(askedMinor) => {
                change({ askedMinor });
              }}
            />
          </>
        )}
        <AreaField
          id="summary"
          label="In a few lines"
          hint="What the money is for. Leave out anything that says who a person is."
          optional
          form={form}
          value={draft.summary}
          onChange={(summary) => {
            change({ summary });
          }}
        />
        <SelectField
          id="ownerId"
          label="Looked after by"
          form={form}
          value={draft.ownerId}
          onChange={(ownerId) => {
            change({ ownerId });
          }}
        >
          {options(withHeld(choices.owners, bid?.owner ?? null))}
        </SelectField>
      </Panel>
      <Panel title="Dates">
        <DayField
          id="deadlineOn"
          label="When the funder must have it"
          hint="Leave it empty to use the day the fund closes, if it has one."
          optional
          form={form}
          value={draft.deadlineOn}
          onChange={(deadlineOn) => {
            change({ deadlineOn });
          }}
        />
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
        <DayField
          id="startsOn"
          label="When the work would start"
          optional
          form={form}
          value={draft.startsOn}
          onChange={(startsOn) => {
            change({ startsOn });
          }}
        />
        <DayField
          id="endsOn"
          label="When the work would end"
          optional
          form={form}
          value={draft.endsOn}
          onChange={(endsOn) => {
            change({ endsOn });
          }}
        />
      </Panel>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {submit}
        </Button>
        <LinkButton to={cancel}>Cancel</LinkButton>
      </div>
    </form>
  );
}
