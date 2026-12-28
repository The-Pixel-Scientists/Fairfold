// SPDX-License-Identifier: AGPL-3.0-or-later
//
// "What did they ask for?", under a grantee's message (ADR 0097). A member
// ticks each kind of change the message asks for, fills in the few boxes it
// opens, and saves them together. Each is decided on its own afterwards.

import {
  Button,
  CurrencyInput,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  Select,
  Textarea,
  useLeaveGuard,
  useSubmit,
} from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';
import { naming, useRequestKey } from '@pixel-scientists/ui/tool';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type {
  ChangeKind,
  ChangeOptions,
  VariationRequestKind,
  VariationRequestList,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';
import { refuse } from '../programme/problems.ts';
import {
  BOXES,
  boxFor,
  emptyDraft,
  emptyMove,
  everyBox,
  hasLines,
  moveBox,
  readDraft,
  tickBox,
} from './draft.ts';
import type { ChangeDraft, MoveDraft } from './draft.ts';
import { saveChanges } from './loaders.ts';
import { lineWords } from './words.ts';

interface FieldsProps {
  readonly draft: ChangeDraft;
  readonly options: ChangeOptions;
  readonly form: UseSubmit;
  readonly edit: (part: Partial<ChangeDraft>) => void;
}

const SIDE_BY_SIDE = 'grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2';

function ReportFields({ draft, options, form, edit }: FieldsProps) {
  return (
    <div className={SIDE_BY_SIDE}>
      <FormField id={BOXES.reportId} label="Report" error={form.errorFor(BOXES.reportId)}>
        <Select
          value={draft.reportId}
          onChange={(event) => {
            edit({ reportId: event.currentTarget.value });
          }}
        >
          <option value="">Choose a report</option>
          {options.reports.map(({ id, title, dueOn }) => (
            <option key={id} value={id}>
              {title}, due {formatDate(dueOn)}
            </option>
          ))}
        </Select>
      </FormField>
      <DateInput
        id={BOXES.dueOn}
        legend="New date"
        value={draft.dueOn}
        error={form.errorFor(BOXES.dueOn)}
        onChange={(dueOn) => {
          edit({ dueOn });
        }}
      />
    </div>
  );
}

function MoveFields({ draft, options, form, edit }: FieldsProps) {
  const added = useRef(0);
  const change = (key: string, part: Partial<MoveDraft>) => {
    edit({ moves: draft.moves.map((move) => (move.key === key ? { ...move, ...part } : move)) });
  };
  if (!hasLines(options)) {
    return (
      <FormField
        id={BOXES.movesInWords}
        label="What moves, and where to"
        hint="This grant has no budget lines to choose from."
        error={form.errorFor(BOXES.movesInWords)}
      >
        <Textarea
          rows={2}
          value={draft.movesInWords}
          onChange={(event) => {
            edit({ movesInWords: event.currentTarget.value });
          }}
        />
      </FormField>
    );
  }
  const several = draft.moves.length > 1;
  return (
    <div className="flex flex-col gap-4">
      {draft.moves.map((move, index) => {
        const line = (box: 'from' | 'to', label: string) => (
          <FormField
            id={moveBox(index, box)}
            label={label}
            error={form.errorFor(moveBox(index, box))}
          >
            <Select
              value={move[box]}
              onChange={(event) => {
                change(move.key, { [box]: event.currentTarget.value });
              }}
            >
              <option value="">Choose a budget line</option>
              {options.budgetLines.map((budget, place) => (
                <option key={lineWords(budget)} value={String(place)}>
                  {lineWords(budget)}
                  {box === 'from' && ` (${pounds(budget.leftMinor, options.currency)} left)`}
                </option>
              ))}
            </Select>
          </FormField>
        );
        return (
          <fieldset key={move.key} className="flex flex-col gap-4">
            <legend className="sr-only">Move {String(index + 1)}</legend>
            <div className={SIDE_BY_SIDE}>
              {line('from', 'From')}
              {line('to', 'To')}
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <FormField
                id={moveBox(index, 'amount')}
                label="Amount"
                error={form.errorFor(moveBox(index, 'amount'))}
              >
                <CurrencyInput
                  value={move.amount}
                  currency={options.currency}
                  onChange={(amount) => {
                    change(move.key, { amount });
                  }}
                />
              </FormField>
              {several && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    edit({ moves: draft.moves.filter(({ key }) => key !== move.key) });
                  }}
                >
                  Remove<span className="sr-only"> move {String(index + 1)}</span>
                </Button>
              )}
            </div>
          </fieldset>
        );
      })}
      {/* A quiet button is padded, so it is drawn back to line up with the boxes. */}
      <div className="-ml-3">
        <Button
          variant="quiet"
          onClick={() => {
            added.current += 1;
            edit({ moves: [...draft.moves, emptyMove(`added-${String(added.current)}`)] });
          }}
        >
          Move money between other lines too
        </Button>
      </div>
    </div>
  );
}

/** The boxes a ticked kind opens. */
function Fields({ kind, ...props }: FieldsProps & { kind: VariationRequestKind }): ReactNode {
  const { draft, options, form, edit } = props;
  switch (kind) {
    case 'report':
      return <ReportFields {...props} />;
    case 'time':
      return (
        <div className={SIDE_BY_SIDE}>
          <DateInput
            id={BOXES.endsOn}
            legend={
              options.endsOn === null ? 'Finish by' : `Finish by, now ${formatDate(options.endsOn)}`
            }
            value={draft.endsOn}
            error={form.errorFor(BOXES.endsOn)}
            onChange={(endsOn) => {
              edit({ endsOn });
            }}
          />
        </div>
      );
    case 'budget':
      return <MoveFields {...props} />;
    case 'amount':
      return (
        <FormField
          id={BOXES.award}
          label={
            options.awardMinor === null
              ? 'New award'
              : `New award, now ${pounds(options.awardMinor, options.currency)}`
          }
          error={form.errorFor(BOXES.award)}
        >
          <CurrencyInput
            value={draft.award}
            currency={options.currency}
            onChange={(award) => {
              edit({ award });
            }}
          />
        </FormField>
      );
    case 'other':
      return (
        <FormField
          id={BOXES.other}
          label="Say what in a sentence"
          error={form.errorFor(BOXES.other)}
        >
          <Input
            value={draft.other}
            onChange={(event) => {
              edit({ other: event.currentTarget.value });
            }}
          />
        </FormField>
      );
  }
}

/** One kind of change: its box to tick, and what it opens. */
function Kind({
  kind: { kind, label, about },
  unavailable,
  ...props
}: FieldsProps & { kind: ChangeKind; unavailable: string | null }) {
  const { draft, form, edit } = props;
  const aboutId = useId();
  const errorId = useId();
  const ticked = draft.ticked.includes(kind);
  const error = form.errorFor(tickBox(kind));
  const words = unavailable ?? about;
  return (
    <li className="flex flex-col gap-3 border-t border-divider p-4 sm:px-5">
      {error !== undefined && (
        <p id={errorId} className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <label className="flex items-start gap-3 text-body">
        <input
          id={tickBox(kind)}
          type="checkbox"
          className="mt-0.5 size-6 shrink-0 accent-accent"
          checked={ticked}
          disabled={unavailable !== null}
          aria-describedby={error === undefined ? aboutId : `${errorId} ${aboutId}`}
          onChange={(event) => {
            const on = event.currentTarget.checked;
            // Kept in the order the kinds are listed, which is the order they are saved in.
            edit({
              ticked: props.options.kinds
                .map((one) => one.kind)
                .filter((one) => (one === kind ? on : draft.ticked.includes(one))),
            });
          }}
        />
        <span className="min-w-0 pt-0.5 font-semibold text-ink wrap-break-word">{label}</span>
      </label>
      {!ticked && words !== '' && (
        <p id={aboutId} className="-mt-2 pl-9 text-sm text-muted">
          {words}
        </p>
      )}
      {ticked && (
        <div role="group" aria-label={label} className="sm:pl-9">
          <Fields kind={kind} {...props} />
        </div>
      )}
    </li>
  );
}

export function ChangeForm({
  submissionId,
  messageId,
  options,
  already,
  onSaved,
  onCancel,
}: {
  submissionId: string;
  messageId: string;
  options: ChangeOptions;
  /** How many changes the message has led to so far. */
  already: number;
  onSaved: (list: VariationRequestList, count: number) => void;
  onCancel: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const requestKey = useRequestKey();
  const [draft, setDraft] = useState(() => emptyDraft(options));
  const count = draft.ticked.length;
  useLeaveGuard(count > 0);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  const form = useSubmit(
    everyBox(draft, options),
    naming(
      (field) => {
        const [, index, rest = ''] = /^(?:body\.)?changes\.(\d+)\.?(.*)$/.exec(field) ?? [];
        const kind = index === undefined ? undefined : draft.ticked[Number(index)];
        return kind === undefined ? field : boxFor(kind, rest);
      },
      async () => {
        const { changes, problems } = readDraft(draft, options);
        refuse(problems);
        // The count makes a second, equal set of changes its own, and a lost attempt tried again the same.
        const { idempotencyKey } = requestKey({ changes, already });
        onSaved(
          await saveChanges({ submissionId, messageId }, { changes }, { idempotencyKey }),
          changes.length,
        );
      },
    ),
  );

  return (
    <form
      noValidate
      onSubmit={form.onSubmit}
      aria-labelledby={headingId}
      className="overflow-hidden rounded-lg border border-accent bg-surface"
    >
      <div className="flex flex-col gap-1 bg-accent-soft p-4 sm:px-5">
        <h3
          id={headingId}
          ref={heading}
          tabIndex={-1}
          className="text-lg font-semibold tracking-tight text-ink"
        >
          What did they ask for?
        </h3>
        <p className="text-body text-muted">
          Tick each one. They are saved together and decided separately.
        </p>
      </div>
      {form.errors.length > 0 && (
        <div className="p-4 sm:px-5">
          <ErrorSummary key={form.attempt} errors={form.errors} />
        </div>
      )}
      <ul>
        {options.kinds.map((kind) => (
          <Kind
            key={kind.kind}
            kind={kind}
            unavailable={
              kind.kind === 'report' && options.reports.length === 0
                ? 'No report on this grant is still to come.'
                : null
            }
            draft={draft}
            options={options}
            form={form}
            edit={(part) => {
              setDraft((now) => ({ ...now, ...part }));
            }}
          />
        ))}
      </ul>
      <div className="flex flex-wrap gap-3 border-t border-divider p-4 sm:px-5">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {count === 0
            ? 'Save the changes'
            : `Save ${String(count)} ${count === 1 ? 'change' : 'changes'}`}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
