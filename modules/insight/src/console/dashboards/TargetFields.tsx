// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a headline figure should reach, so its tile can say whether it does.

import { ProblemError } from '@pixel-scientists/domain/api';
import { Button, FormField, Input, Select } from '@pixel-scientists/ui';

import { targetDirections, targetSchema } from '../../contracts/index.ts';
import type { Target, TargetDirection } from '../../contracts/index.ts';

/** A target as its boxes hold it. */
export interface DraftTarget {
  /** Whether the boxes show at all. */
  on: boolean;
  value: string;
  better: TargetDirection;
  within: string;
}

export const NO_TARGET: DraftTarget = { on: false, value: '', better: 'higher', within: '10' };

export const draftTargetOf = (target: Target | null): DraftTarget =>
  target === null
    ? NO_TARGET
    : {
        on: true,
        value: String(target.value),
        better: target.better,
        within: String(target.within),
      };

const directions: Record<TargetDirection, string> = {
  higher: 'Reach it or more',
  lower: 'Stay at it or less',
};

/** "50,000" and "£50,000" are both 50000. Anything else is not a number. */
const numberIn = (text: string): number =>
  text.trim() === '' ? Number.NaN : Number(text.replace(/[£$€,\s]/g, ''));

/** The target to send. A box that does not hold a number is refused beside the reports. */
export function targetOf(target: DraftTarget, index: number): Target | null {
  if (!target.on) return null;
  const parsed = targetSchema.safeParse({
    value: numberIn(target.value),
    better: target.better,
    within: numberIn(target.within),
  });
  if (parsed.success) return parsed.data;
  throw new ProblemError(400, 'Check the target and try again.', {
    errors: [
      {
        field: 'tiles',
        message: `Report ${String(index + 1)}: enter its target as a number, and how close counts as close as a whole percentage from 0 to 100.`,
      },
    ],
  });
}

export function TargetFields({
  index,
  name,
  target,
  onChange,
}: {
  index: number;
  name: string;
  target: DraftTarget;
  onChange: (target: DraftTarget) => void;
}) {
  if (!target.on) {
    return (
      <Button
        className="self-start"
        aria-label={`Set a target: ${name}`}
        onClick={() => {
          onChange({ ...target, on: true });
        }}
      >
        Set a target
      </Button>
    );
  }
  const id = (part: string) => `target-${String(index)}-${part}`;
  return (
    <div
      role="group"
      aria-label={`Target for ${name}`}
      className="flex flex-wrap items-end gap-3 border-t border-divider pt-3"
    >
      <div className="w-52">
        <FormField label="The figure should" id={id('better')}>
          <Select
            value={target.better}
            onChange={(event) => {
              const better = targetDirections.find((each) => each === event.target.value);
              if (better !== undefined) onChange({ ...target, better });
            }}
          >
            {targetDirections.map((direction) => (
              <option key={direction} value={direction}>
                {directions[direction]}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <div className="w-40">
        <FormField label="Target" id={id('value')}>
          <Input
            inputMode="decimal"
            value={target.value}
            onChange={(event) => {
              onChange({ ...target, value: event.target.value });
            }}
          />
        </FormField>
      </div>
      <div className="w-52">
        <FormField label="Close to it, within (%)" id={id('within')}>
          <Input
            inputMode="numeric"
            value={target.within}
            onChange={(event) => {
              onChange({ ...target, within: event.target.value });
            }}
          />
        </FormField>
      </div>
      <Button
        aria-label={`Remove target: ${name}`}
        onClick={() => {
          onChange(NO_TARGET);
        }}
      >
        Remove target
      </Button>
      <p className="basis-full text-sm text-muted">
        Give money in pounds, not pence. A figure that misses by no more than the percentage shows
        as close, in amber.
      </p>
    </div>
  );
}
