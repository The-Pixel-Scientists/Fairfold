// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { Checkbox, useLoad, useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { addAnswer, updateAnswer } from '../contracts/index.ts';
import type { Answer } from '../contracts/index.ts';
import { AreaField, DayField, options, SelectField, TextField } from './Fields.tsx';
import { loadTopics } from './loaders.ts';
import { FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';

/** Keeps a new answer, or changes one. Changed words become its next version. */
export function AnswerDialog({
  answer,
  onClose,
  onSaved,
}: {
  answer?: Answer;
  onClose: () => void;
  onSaved: (answer: Answer) => void;
}) {
  const { state } = useLoad(loadTopics);
  const [draft, setDraft] = useState({
    title: answer?.title ?? '',
    topicId: answer?.topic?.id ?? '',
    reviewOn: answer?.reviewOn ?? null,
    body: answer?.versions[0]?.body ?? '',
    archived: answer?.archived ?? false,
  });
  const change = (part: Partial<typeof draft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const opened = useOpened(answer);
  const form = useSubmit(
    ['title', 'topicId', 'reviewOn', 'body'],
    naming(topField, async () => {
      const { archived, topicId, ...rest } = draft;
      const body = { ...rest, topicId: topicId === '' ? null : topicId };
      onSaved(
        await (answer === undefined
          ? call(addAnswer, { body })
          : opened((options) =>
              call(
                updateAnswer,
                { params: { answerId: answer.id }, body: { ...body, archived } },
                options,
              ),
            )),
      );
    }),
  );
  const topics = state.status === 'ready' ? state.value : [];
  const held = answer?.topic ?? null;
  return (
    <FormDialog
      title={answer === undefined ? 'Keep an answer' : `Change ${answer.title}`}
      submit="Save answer"
      form={form}
      onClose={onClose}
    >
      <TextField
        id="title"
        label="Title"
        hint="What your team would look for, such as How we keep young people safe."
        form={form}
        value={draft.title}
        onChange={(title) => {
          change({ title });
        }}
      />
      <SelectField
        id="topicId"
        label="Topic"
        optional
        form={form}
        value={draft.topicId}
        onChange={(topicId) => {
          change({ topicId });
        }}
      >
        <option value="">None</option>
        {options(
          held === null || topics.some(({ id }) => id === held.id) ? topics : [held, ...topics],
        )}
      </SelectField>
      <AreaField
        id="body"
        label="Answer"
        hint="Leave out names, and anything else that says who a person you help is."
        rows={12}
        form={form}
        value={draft.body}
        onChange={(body) => {
          change({ body });
        }}
      />
      <DayField
        id="reviewOn"
        label="Read it again on"
        hint="For figures and facts that go out of date."
        optional
        form={form}
        value={draft.reviewOn}
        onChange={(reviewOn) => {
          change({ reviewOn });
        }}
      />
      {answer !== undefined && (
        <Checkbox
          label="No longer in use, so nobody is offered it for a bid"
          checked={draft.archived}
          onCheckedChange={(archived) => {
            change({ archived });
          }}
        />
      )}
    </FormDialog>
  );
}
