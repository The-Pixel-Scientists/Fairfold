// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The ballot itself: one form for each way of voting. Everything on it is
// the browser's own control, so it works by keyboard, touch and voice.

import type { PublicVote } from '@pixel-scientists/grants/contracts';
import { Button, FieldGroup, RadioGroup } from '@pixel-scientists/ui';
import { useEffect, useId, useRef } from 'react';

import { costOf, money, moved } from './choices.ts';

export interface BallotProps {
  vote: PublicVote;
  /** Ids in the voter's order. */
  choices: readonly string[];
  onChange: (choices: string[]) => void;
  /** What to do, which names the group. */
  legend: string;
  error: string | undefined;
}

export const BALLOT_ID = 'ballot';

function Several({ vote, choices, onChange, legend, error }: BallotProps) {
  const base = useId();
  const budget = vote.kind === 'budget' ? vote.budgetMinor : null;
  const spent = costOf(vote, choices);
  return (
    <div className="flex flex-col gap-4">
      <FieldGroup legend={legend} error={error} id={BALLOT_ID}>
        {vote.options.map((option, index) => (
          <div key={option.id} className="flex items-start gap-3 border-b border-divider py-3">
            <input
              id={index === 0 ? BALLOT_ID : `${base}-${option.id}`}
              type="checkbox"
              checked={choices.includes(option.id)}
              aria-describedby={`${base}-${option.id}-about`}
              onChange={(event) => {
                onChange(
                  event.currentTarget.checked
                    ? [...choices, option.id]
                    : choices.filter((id) => id !== option.id),
                );
              }}
              className="size-6 shrink-0 accent-accent"
            />
            <div className="flex min-w-0 flex-col gap-1">
              <label
                htmlFor={index === 0 ? BALLOT_ID : `${base}-${option.id}`}
                className="text-lg font-medium text-ink"
              >
                {option.title}
                {option.costMinor !== null && ` (${money(vote, option.costMinor)})`}
              </label>
              <p
                id={`${base}-${option.id}-about`}
                className="text-body whitespace-pre-line text-muted"
              >
                {option.summary}
              </p>
            </div>
          </div>
        ))}
      </FieldGroup>
      <p role="status" className="text-lg font-medium text-ink">
        {budget === null
          ? `You have chosen ${String(choices.length)} of up to ${String(vote.maxChoices ?? 0)}.`
          : spent > budget
            ? `You are ${money(vote, spent - budget)} over the ${money(vote, budget)} budget.`
            : `You have ${money(vote, budget - spent)} left of ${money(vote, budget)}.`}
      </p>
    </div>
  );
}

function Ranked({ vote, choices, onChange, legend, error }: BallotProps) {
  const titles = new Map(vote.options.map(({ id, title }) => [id, title]));
  const full = choices.length >= (vote.maxChoices ?? vote.options.length);
  const rest = vote.options.filter(({ id }) => !choices.includes(id));
  const order = useRef<HTMLParagraphElement>(null);
  const before = useRef(choices);
  // The button somebody pressed often goes with the choice it made, so the
  // keyboard goes to the line that says where their order stands.
  useEffect(() => {
    if (before.current !== choices && document.activeElement === document.body) {
      order.current?.focus();
    }
    before.current = choices;
  }, [choices]);
  return (
    <FieldGroup legend={legend} error={error} id={BALLOT_ID}>
      <section aria-label="Your order" className="flex flex-col gap-2 rounded-lg bg-sunken p-4">
        <p ref={order} tabIndex={-1} role="status" className="text-body font-medium text-ink">
          {choices.length === 0
            ? 'You have not chosen any yet.'
            : `Your order, with ${String(choices.length)} of up to ${String(vote.maxChoices ?? 0)} chosen.`}
        </p>
        {choices.length > 0 && (
          <ol className="flex flex-col divide-y divide-divider">
            {choices.map((id, index) => (
              <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 grow text-lg text-ink">
                  {String(index + 1)}. {titles.get(id)}
                </span>
                <span className="flex flex-wrap gap-1">
                  {index > 0 && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        onChange(moved(choices, index, -1));
                      }}
                    >
                      Move up<span className="sr-only"> {titles.get(id)}</span>
                    </Button>
                  )}
                  {index < choices.length - 1 && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        onChange(moved(choices, index, 1));
                      }}
                    >
                      Move down<span className="sr-only"> {titles.get(id)}</span>
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    onClick={() => {
                      onChange(choices.filter((other) => other !== id));
                    }}
                  >
                    Take off<span className="sr-only"> {titles.get(id)}</span>
                  </Button>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <ul role="list" className="flex flex-col">
        {rest.map((option, index) => (
          <li
            key={option.id}
            className="flex flex-col items-start gap-2 border-b border-divider py-4 last:border-b-0"
          >
            <span className="text-lg font-medium text-ink">{option.title}</span>
            {option.summary !== '' && (
              <span className="text-body whitespace-pre-line text-muted">{option.summary}</span>
            )}
            {!full && (
              <Button
                id={index === 0 ? BALLOT_ID : undefined}
                onClick={() => {
                  onChange([...choices, option.id]);
                }}
              >
                Make it number {String(choices.length + 1)}
                <span className="sr-only"> ({option.title})</span>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </FieldGroup>
  );
}

export function Ballot(props: BallotProps) {
  const { vote, choices, onChange, legend, error } = props;
  if (vote.kind === 'ranked') return <Ranked {...props} />;
  if (vote.kind !== 'one') return <Several {...props} />;
  return (
    <RadioGroup
      id={BALLOT_ID}
      name="ballot"
      legend={legend}
      error={error}
      value={choices[0] ?? ''}
      onValueChange={(id) => {
        onChange([id]);
      }}
      options={vote.options.map(({ id, title, summary }) => ({
        value: id,
        label: <span className="text-lg font-medium">{title}</span>,
        ...(summary === '' ? {} : { hint: <span className="whitespace-pre-line">{summary}</span> }),
      }))}
    />
  );
}
