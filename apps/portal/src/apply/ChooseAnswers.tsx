// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What was typed here and not saved, beside what has been saved from somewhere
// else since. Nothing is saved until the person has seen both and chosen, so
// older answers never go over newer ones by themselves.

import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import { AnswerView, Button, SaveStatus } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { screensOf } from './form.ts';
import { helpers } from './helpers.ts';
import { Block } from './parts.tsx';

/** Which answers the person chose to carry on with. */
export type Choice = 'typed' | 'saved';

/** What the page says at the top once it opens with one or the other. */
export const keptWords = {
  typed: 'We kept what you typed last time. We are saving it now.',
  saved: 'These are the saved answers. What you typed before is no longer kept.',
};

/** Shows the questions the two answer differently, as each has them. */
export function ChooseAnswers({
  what,
  definition,
  saved,
  savedAt,
  typed,
  different,
  onChoose,
  children,
}: {
  what: 'report' | 'application';
  definition: FormDefinition;
  saved: Answers;
  savedAt: string | null;
  typed: Answers;
  different: ReadonlySet<string>;
  onChoose: (choice: Choice) => void;
  /** The way back, below both. */
  children: ReactNode;
}) {
  const visible = [...different].map((id) => ({ id }));
  const sections = screensOf(definition).filter((section) =>
    section.fields.some(({ id }) => different.has(id)),
  );
  return (
    <>
      <div className="flex max-w-prose flex-col gap-3 rounded-md border-2 border-warning bg-warning-soft p-4">
        <h2 className="text-lg font-semibold text-ink">You have unsaved answers from before</h2>
        <p className="text-body text-ink">
          This {what} has changed since you typed them, perhaps in another window or by a colleague.
          We have not saved what you typed here.
        </p>
        <p className="text-body text-ink">
          Below are the questions with different answers. Choose which answers to carry on with. We
          do not keep the others.
        </p>
      </div>
      <Block title="What is saved now">
        {savedAt !== null && (
          <SaveStatus dated state={{ status: 'saved', at: new Date(savedAt) }} />
        )}
        <AnswerView
          sections={sections}
          visible={visible}
          answers={saved}
          helpers={helpers}
          headingLevel="h3"
        />
        <div>
          <Button
            className="w-full sm:w-auto"
            onClick={() => {
              onChoose('saved');
            }}
          >
            Carry on with the saved answers
          </Button>
        </div>
      </Block>
      <Block title="What you typed before">
        <AnswerView
          sections={sections}
          visible={visible}
          answers={typed}
          helpers={helpers}
          headingLevel="h3"
        />
        <div>
          <Button
            className="w-full sm:w-auto"
            onClick={() => {
              onChoose('typed');
            }}
          >
            Use what I typed before
          </Button>
        </div>
      </Block>
      {children}
    </>
  );
}
