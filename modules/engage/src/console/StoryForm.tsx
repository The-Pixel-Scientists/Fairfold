// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  Textarea,
  useLeaveGuard,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { createStory, MAX_STORY, updateStory } from '../contracts/index.ts';
import type { Story } from '../contracts/index.ts';
import { LinkButton } from './Page.tsx';
import { STORIES_PATH, storyPath } from './paths.ts';
import { naming, topField } from './problems.ts';

/** The form's boxes, first first. The words' box is `words`, the request's field `body`. */
const FIELDS = ['title', 'words'];
const boxFor = (field: string) => {
  const top = topField(field);
  return top === 'body' ? 'words' : top;
};

/** Writes a draft story or, given one, changes it, then opens the story's page. */
export function StoryForm({ story }: { story?: Story }) {
  const navigate = useNavigate();
  const [initial] = useState(() => ({ title: story?.title ?? '', words: story?.body ?? '' }));
  const [draft, setDraft] = useState(initial);
  const [savedId, setSavedId] = useState<string | null>(null);
  useLeaveGuard(savedId === null && JSON.stringify(draft) !== JSON.stringify(initial));

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (savedId !== null) navigate(storyPath(savedId));
  }, [savedId, navigate]);

  const opened = useOpened(story);
  const form = useSubmit(
    FIELDS,
    naming(boxFor, async () => {
      const body = { title: draft.title, body: draft.words };
      setSavedId(
        story === undefined
          ? (await call(createStory, { body })).id
          : (
              await opened((options) =>
                call(updateStory, { params: { storyId: story.id }, body }, options),
              )
            ).id,
      );
    }),
  );

  if (story !== undefined && story.state !== 'draft') {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <Notice tone="warning" title="This story can no longer be changed">
          It has been published, so what people read stays on record. Write a new story to say
          something else.
        </Notice>
        <div>
          <LinkButton to={storyPath(story.id)}>Back to story</LinkButton>
        </div>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField id="title" label="Title" error={form.errorFor('title')}>
        <Input
          value={draft.title}
          autoComplete="off"
          onChange={(event) => {
            setDraft({ ...draft, title: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="words"
        label="The story"
        hint={`Plain text, up to ${formatNumber(MAX_STORY)} characters. Leave a blank line between paragraphs. Say only what the people in it have agreed to.`}
        error={form.errorFor('words')}
      >
        <Textarea
          rows={14}
          value={draft.words}
          onChange={(event) => {
            setDraft({ ...draft, words: event.currentTarget.value });
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save draft
        </Button>
        <LinkButton to={story === undefined ? STORIES_PATH : storyPath(story.id)}>
          Cancel
        </LinkButton>
      </div>
    </form>
  );
}
