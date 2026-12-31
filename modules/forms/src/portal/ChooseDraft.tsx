// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a person typed here, beside what they have saved from somewhere else
// since. Nothing is saved until they have seen both and chosen, so a shorter
// answer never goes over a longer one by itself.

import { cleanAnswers, projectAnswers } from '@pixel-scientists/domain/forms';
import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import { AnswerView, Button, Notice, PageHeading } from '@pixel-scientists/ui';
import { useEffect, useId, useRef } from 'react';

import { helpers } from './helpers.ts';

/** The answer as text, with the parts of each table row and amount in one order. */
const comparable = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) =>
    typeof part === 'object' && part !== null && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  );

/** The ids of the questions that two sets of answers answer differently, as their owner sees them. */
export function differentAnswers(
  definition: FormDefinition,
  one: Answers,
  other: Answers,
): Set<string> {
  const [first, second] = [one, other].map((answers) =>
    projectAnswers(definition, cleanAnswers(definition, answers), 'respondent'),
  ) as [Answers, Answers];
  return new Set(
    [...new Set([...Object.keys(first), ...Object.keys(second)])].filter(
      (id) => comparable(first[id] ?? null) !== comparable(second[id] ?? null),
    ),
  );
}

function Version({
  title,
  definition,
  answers,
  different,
  button,
  onChoose,
}: {
  title: string;
  definition: FormDefinition;
  answers: Answers;
  different: ReadonlySet<string>;
  button: string;
  onChoose: () => void;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <h2 id={titleId} className="text-xl font-semibold text-ink">
        {title}
      </h2>
      <AnswerView
        sections={definition.sections.filter(({ fields }) =>
          fields.some(({ id }) => different.has(id)),
        )}
        visible={[...different].map((id) => ({ id }))}
        answers={answers}
        helpers={helpers}
        headingLevel="h3"
      />
      <div>
        <Button className="w-full sm:w-auto" onClick={onChoose}>
          {button}
        </Button>
      </div>
    </section>
  );
}

export function ChooseDraft({
  title,
  definition,
  saved,
  typed,
  onChoose,
}: {
  title: string;
  definition: FormDefinition;
  saved: Answers;
  typed: Answers;
  onChoose: (choice: 'typed' | 'saved') => void;
}) {
  const different = differentAnswers(definition, typed, saved);
  const top = useRef<HTMLDivElement>(null);
  // It takes the place of the question they were answering, so it takes the focus too.
  useEffect(() => {
    top.current?.querySelector<HTMLElement>('h1')?.focus();
  }, []);
  return (
    <div ref={top} className="flex max-w-prose flex-col gap-8">
      <PageHeading className="text-3xl sm:text-4xl">{title}</PageHeading>
      <Notice tone="warning" title="Your answers were saved somewhere else">
        You may have this form open in another window or on another device. We have not saved what
        you typed here. Below are the questions with different answers. Choose which answers to
        carry on with. We do not keep the others.
      </Notice>
      <Version
        title="What is saved now"
        definition={definition}
        answers={saved}
        different={different}
        button="Carry on with the saved answers"
        onChoose={() => {
          onChoose('saved');
        }}
      />
      <Version
        title="What you typed here"
        definition={definition}
        answers={typed}
        different={different}
        button="Use what I typed here"
        onChoose={() => {
          onChoose('typed');
        }}
      />
    </div>
  );
}
