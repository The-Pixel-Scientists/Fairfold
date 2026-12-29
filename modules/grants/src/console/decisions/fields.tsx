// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The fields of a decision, shared by the dialog for one and the dialog
// for many.

import {
  CheckboxGroup,
  CurrencyInput,
  FormField,
  RadioGroup,
  Textarea,
} from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { outcomeIds } from '../../contracts/index.ts';
import type { DecisionReason, Outcome } from '../../contracts/index.ts';
import { useOutcomeWord } from '../wording.ts';
import { isOutcome } from './draft.ts';

export interface OutcomeFieldProps {
  id: string;
  value: Outcome | '';
  onChange: (outcome: Outcome) => void;
  error: string | undefined;
}

export function OutcomeField({ id, value, onChange, error }: OutcomeFieldProps) {
  const outcomeWord = useOutcomeWord();
  const options = outcomeIds.map((outcome) => ({
    value: outcome,
    label: outcomeWord(outcome),
    ...(outcome === 'accepted' && { hint: 'Offers a grant. You enter the amount next.' }),
  }));
  return (
    <RadioGroup
      id={id}
      legend="Outcome"
      name={id}
      value={value}
      onValueChange={(next) => {
        if (isOutcome(next)) onChange(next);
      }}
      options={options}
      error={error}
    />
  );
}

export interface AmountFieldProps {
  id: string;
  label: ReactNode;
  hint?: string;
  value: unknown;
  onChange: (amount: unknown) => void;
  error: string | undefined;
  /** The round's currency (#144). */
  currency: string;
}

export function AmountField({
  id,
  label,
  hint,
  value,
  onChange,
  error,
  currency,
}: AmountFieldProps) {
  return (
    <FormField id={id} label={label} hint={hint} error={error}>
      <CurrencyInput currency={currency} value={value} onChange={onChange} />
    </FormField>
  );
}

export interface ReasonsFieldProps {
  id: string;
  /** The reasons to choose from. With none, nothing shows. */
  offered: readonly DecisionReason[];
  values: readonly string[];
  onChange: (reasons: string[]) => void;
  error: string | undefined;
  /** What else to know before choosing, such as what leaving it alone does. */
  more?: string;
}

/** Why there is no award, for staff alone. */
export function ReasonsField({ id, offered, values, onChange, error, more }: ReasonsFieldProps) {
  if (offered.length === 0) return null;
  return (
    <CheckboxGroup
      id={id}
      name={id}
      legend="Reasons (optional)"
      hint={['Applicants do not see these in the portal, but a copy of their data has them.', more]
        .filter(Boolean)
        .join(' ')}
      values={values}
      onValuesChange={onChange}
      error={error}
      options={offered.map(({ key, label, about }) => ({
        value: key,
        label: (
          <>
            {label}
            {about !== '' && <span className="block text-sm text-muted">{about}</span>}
          </>
        ),
      }))}
    />
  );
}

export interface FeedbackFieldProps {
  id: string;
  value: string;
  onChange: (feedback: string) => void;
  error: string | undefined;
  label?: string;
  more?: string;
}

/** What the applicant is told, once the decision is released. */
export function FeedbackField({
  id,
  value,
  onChange,
  error,
  label = 'Feedback for the applicant',
  more,
}: FeedbackFieldProps) {
  return (
    <FormField
      id={id}
      label={label}
      optional
      hint={['They read it with their outcome, once you release the decision.', more]
        .filter(Boolean)
        .join(' ')}
      error={error}
    >
      <Textarea
        rows={5}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}
