// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a vote works (#119): what voters read first, how they choose, when it
// is open, whether anybody can sign up, and how long the register is kept.
// The same form starts a vote and changes one that is still being set up.

import type { Currency } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  CurrencyInput,
  ErrorSummary,
  FormField,
  Input,
  RadioGroup,
  Textarea,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { voteKinds } from '../../contracts/index.ts';
import type { VoteInput, VoteKind } from '../../contracts/index.ts';
import { MomentFields } from '../programme/MomentFields.tsx';
import { naming, topField } from '../programme/problems.ts';
import { VOTE_FIELDS, voteBody } from './voteDraft.ts';
import type { VoteDraft } from './voteDraft.ts';
import { kindHints } from './words.ts';

const kinds = (Object.keys(voteKinds) as VoteKind[]).map((value) => ({
  value,
  label: voteKinds[value],
  hint: kindHints[value],
}));

const id = (field: string) => `vote-${field}`;

export interface VoteFormProps {
  /** Names the form for screen readers. */
  label: string;
  initial: VoteDraft;
  /** The round's currency, which the budget and costs are in. */
  currency: Currency;
  /** Which clock the times are on. */
  zone: string;
  submit: string;
  save: (body: VoteInput) => Promise<void>;
  onCancel?: () => void;
  /** Goes above the first question, such as a choice of round. */
  children?: ReactNode;
  /** Ids of boxes in `children` that a problem may name. */
  extraFields?: readonly string[];
}

export function VoteForm({
  label,
  initial,
  currency,
  zone,
  submit,
  save,
  onCancel,
  children,
  extraFields = [],
}: VoteFormProps) {
  const [draft, setDraft] = useState(initial);
  const edit = (change: Partial<VoteDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const form = useSubmit(
    [...extraFields, ...VOTE_FIELDS.map(id)],
    naming(
      (field) => id(topField(field)),
      async () => {
        await save(voteBody(draft));
      },
    ),
  );
  const error = (field: (typeof VOTE_FIELDS)[number]) => form.errorFor(id(field));
  const limited = draft.kind === 'several' || draft.kind === 'ranked';
  return (
    <form
      noValidate
      data-open-form
      aria-label={label}
      onSubmit={form.onSubmit}
      className="flex max-w-3xl flex-col gap-5"
    >
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {children}
      <FormField
        id={id('title')}
        label="Title"
        hint="Voters see it at the top of the page, for example Harbour Fund: you decide."
        error={error('title')}
      >
        <Input
          value={draft.title}
          autoComplete="off"
          onChange={(event) => {
            edit({ title: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id={id('introduction')}
        label="Introduction"
        optional
        hint="What the money is for and what happens after the vote."
        error={error('introduction')}
      >
        <Textarea
          rows={4}
          value={draft.introduction}
          onChange={(event) => {
            edit({ introduction: event.currentTarget.value });
          }}
        />
      </FormField>
      <RadioGroup
        id={id('kind')}
        legend="How people vote"
        name="kind"
        value={draft.kind}
        options={kinds}
        error={error('kind')}
        onValueChange={(kind) => {
          edit({ kind: kind as VoteKind });
        }}
      />
      {limited && (
        <FormField
          id={id('maxChoices')}
          label="The most each voter may choose"
          error={error('maxChoices')}
          className="w-full max-w-sm"
        >
          <Input
            inputMode="numeric"
            className="w-24"
            value={draft.maxChoices}
            onChange={(event) => {
              edit({ maxChoices: event.currentTarget.value });
            }}
          />
        </FormField>
      )}
      {draft.kind === 'budget' && (
        <FormField
          id={id('budgetMinor')}
          label="The budget each voter shares out"
          hint={`In ${currency}, usually what the round has to give.`}
          error={error('budgetMinor')}
          className="w-full max-w-sm"
        >
          <CurrencyInput
            currency={currency}
            value={draft.budget}
            onChange={(budget) => {
              edit({ budget });
            }}
          />
        </FormField>
      )}
      <MomentFields
        id={id('opensAt')}
        word="Opening"
        value={draft.opens}
        dateError={error('opensAt')}
        timeError={error('opensAtTime')}
        zone={zone}
        onChange={(opens) => {
          edit({ opens });
        }}
      />
      <MomentFields
        id={id('closesAt')}
        word="Closing"
        value={draft.closes}
        dateError={error('closesAt')}
        timeError={error('closesAtTime')}
        zone={zone}
        onChange={(closes) => {
          edit({ closes });
        }}
      />
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-1 text-body font-medium text-ink">Who may vote</legend>
        <p className="max-w-prose text-body text-muted">
          Once the vote is started you can list people by email address, or print codes to hand out.
          You can also let people sign up for themselves.
        </p>
        <Checkbox
          id={id('signUp')}
          label="Let anybody who says they may vote sign up with an email address"
          className="justify-start"
          checked={draft.signUp}
          onCheckedChange={(signUp) => {
            edit({ signUp });
          }}
        />
        {draft.signUp && (
          <>
            <FormField
              id={id('eligibility')}
              label="Who may sign up"
              hint="People tick to say this is true of them, for example: I live in the harbour ward and I am 16 or over."
              error={error('eligibility')}
            >
              <Textarea
                rows={2}
                value={draft.eligibility}
                onChange={(event) => {
                  edit({ eligibility: event.currentTarget.value });
                }}
              />
            </FormField>
            <FormField
              id={id('postcodeAreas')}
              label="Postcode areas"
              optional
              hint="The first part of each one, such as EX4 or EX, with commas between them. People are asked for their postcode, and only the first part of it is kept."
              error={error('postcodeAreas')}
            >
              <Input
                value={draft.postcodeAreas}
                autoComplete="off"
                onChange={(event) => {
                  edit({ postcodeAreas: event.currentTarget.value });
                }}
              />
            </FormField>
          </>
        )}
      </fieldset>
      <FormField
        id={id('keepVotersDays')}
        label="Days to keep the list of voters after voting closes"
        hint="Then names and addresses are deleted. The ballots and the count stay, and never say who cast them."
        error={error('keepVotersDays')}
      >
        <Input
          inputMode="numeric"
          className="w-24"
          value={draft.keepVotersDays}
          onChange={(event) => {
            edit({ keepVotersDays: event.currentTarget.value });
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {submit}
        </Button>
        {onCancel !== undefined && (
          <Button variant="quiet" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
