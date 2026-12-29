// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';
import { dateFormatOf, formatClock } from '@pixel-scientists/domain/platform';

import { cx } from '../cx.ts';
import { goToField, labelledProblem } from '../ErrorSummary.tsx';

export type SaveState =
  | { readonly status: 'idle' }
  | { readonly status: 'saving' }
  | { readonly status: 'saved'; readonly at: Date }
  | { readonly status: 'failed' };

export interface SaveStatusProps {
  state: SaveState;
  /** Name the day too when it saved before today, for a draft kept for days ("Saved on 10 December at 2:14pm"). */
  dated?: boolean;
  /** Some answers are held back (`HeldAnswers`), so what was saved is the others. */
  partly?: boolean;
  className?: string;
}

/** As the content style guide writes a time: "2:14pm", and "2pm" on the hour. */
const clockTime = (time: Date): string => formatClock(time.getHours(), time.getMinutes());

/** "10 December", with the year when it is not this year's. */
function dayOf(time: Date, now: Date): string {
  return dateFormatOf({
    day: 'numeric',
    month: 'long',
    ...(time.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(time);
}

function textOf(state: SaveState, dated: boolean, partly: boolean): string {
  switch (state.status) {
    case 'idle':
      return '';
    case 'saving':
      return 'Saving…';
    case 'saved': {
      const now = new Date();
      const saved = partly ? 'Your other answers were saved' : 'Saved';
      return dated && state.at.toDateString() !== now.toDateString()
        ? `${saved} on ${dayOf(state.at, now)} at ${clockTime(state.at)}`
        : `${saved} at ${clockTime(state.at)}`;
    }
    case 'failed':
      return 'Not saved. Check your connection and try again';
  }
}

/**
 * Says whether an answer is safe: "Saving…", "Saved at 2:14pm", or "Not
 * saved. Check your connection and try again". The element is on the page
 * from the start, so a screen reader announces each change politely. Nothing
 * is shown before the first save. What it says as the page opens, such as when
 * a draft was last saved, is there to read but is not announced.
 */
export function SaveStatus({ state, dated = false, partly = false, className }: SaveStatusProps) {
  const text = textOf(state, dated, partly);
  const [arrival] = useState(text);
  return (
    <p
      role="status"
      aria-live={text !== '' && text === arrival ? 'off' : undefined}
      className={cx(
        'text-body',
        state.status === 'failed' ? 'font-medium text-danger' : 'text-muted',
        className,
      )}
    >
      {text}
    </p>
  );
}

export interface HeldAnswersProps {
  /** Each question whose answer cannot be saved as it stands, and what is wrong with it. */
  answers: readonly {
    readonly id: string;
    readonly question: string;
    readonly problem: string;
    /** The id of its field, where the field is on this screen: the line then links to it. */
    readonly fieldId?: string | undefined;
  }[];
}

/**
 * Says which answers a form is holding back until they are put right. The
 * sentence is a live region that is on the page from the start, so a screen
 * reader says it once, when the first answer is held back. The list under it
 * is there to read, and is not said again at each key pressed.
 */
export function HeldAnswers({ answers }: HeldAnswersProps) {
  const held = answers.length > 0;
  return (
    <div className="text-body text-danger">
      <p role="status" className="font-medium">
        {held && 'Some answers are not saved yet. Fix them to save them.'}
      </p>
      {held && (
        <ul className="mt-1 list-disc pl-5">
          {answers.map(({ id, question, problem, fieldId }) => {
            const line = labelledProblem(question, problem);
            return (
              <li key={id}>
                {fieldId === undefined ? (
                  line
                ) : (
                  <a
                    href={`#${fieldId}`}
                    onClick={(event) => {
                      goToField(event, fieldId);
                    }}
                    className="block min-h-target text-danger underline hover:text-danger-hover"
                  >
                    {line}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
