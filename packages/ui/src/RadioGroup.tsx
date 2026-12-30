// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId } from 'react';
import type { ReactNode } from 'react';

import { cx } from './cx.ts';
import { FieldGroup } from './FieldGroup.tsx';

export interface RadioOption {
  value: string;
  /** What choosing it does or means, in a few words. */
  label: ReactNode;
  /** More about the choice, read with its label. */
  hint?: ReactNode;
}

/** The most options of a scale shown side by side. */
const MOST_ACROSS = 7;

export interface RadioGroupProps {
  /** The question, which names the group. */
  legend: ReactNode;
  /** Groups the radio buttons, and is the name a form sends. */
  name: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly RadioOption[];
  /**
   * The options run from one end to the other, such as from strongly agree to
   * strongly disagree. They are shown side by side where there is room, and
   * one under another on a phone. More than seven never fit side by side.
   */
  scale?: boolean;
  /** Help that applies before the person chooses. */
  hint?: ReactNode;
  /** What went wrong and how to fix it. Leave it out when the choice is valid. */
  error?: ReactNode;
  /** The id of the first radio button, so an ErrorSummary can link to it. Generated when left out. */
  id?: string;
  className?: string;
}

/**
 * A question with a few answers, shown together, where the person picks one.
 * Radio buttons are the browser's own: Tab moves into and out of the group,
 * and the arrow keys move between its choices. The legend names the group
 * and its hint and error describe it. Each radio button is 24px across.
 */
export function RadioGroup({
  legend,
  name,
  value,
  onValueChange,
  options,
  scale = false,
  hint,
  error,
  id,
  className,
}: RadioGroupProps) {
  const generatedId = useId();
  const baseId = id ?? generatedId;
  const inputId = (index: number) => (index === 0 ? baseId : `${baseId}-${String(index)}`);

  const across = scale && options.length <= MOST_ACROSS;

  const choices = options.map((option, index) => {
    const optionHintId = `${baseId}-option-${String(index)}`;
    return (
      <div
        key={option.value}
        className={cx(
          'flex min-h-target items-start gap-2 text-body',
          across && '@xl:flex-1 @xl:basis-0 @xl:flex-col @xl:items-center @xl:text-center',
        )}
      >
        <input
          id={inputId(index)}
          type="radio"
          name={name}
          value={option.value}
          checked={option.value === value}
          aria-describedby={option.hint === undefined ? undefined : optionHintId}
          onChange={() => {
            onValueChange(option.value);
          }}
          className="size-6 shrink-0 accent-accent"
        />
        <div className="flex flex-col pt-0.5">
          <label htmlFor={inputId(index)} className="text-ink">
            {option.label}
          </label>
          {option.hint !== undefined && (
            <span id={optionHintId} className="text-muted">
              {option.hint}
            </span>
          )}
        </div>
      </div>
    );
  });

  return (
    <FieldGroup legend={legend} hint={hint} error={error} id={baseId} className={className}>
      {across ? (
        <div className="@container">
          <div className="flex flex-col gap-field-gap @xl:flex-row @xl:gap-3">{choices}</div>
        </div>
      ) : (
        choices
      )}
    </FieldGroup>
  );
}
