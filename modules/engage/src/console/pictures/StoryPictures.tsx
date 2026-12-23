// SPDX-License-Identifier: AGPL-3.0-or-later

import { apiBasePath, call } from '@pixel-scientists/domain/api';
import { Button, Tag } from '@pixel-scientists/ui';
import { useState } from 'react';

import { getStoryPicture, MAX_STORY_PICTURES, removeStoryPicture } from '../../contracts/index.ts';
import type { Story, StoryPicture } from '../../contracts/index.ts';
import { ConfirmDialog, Section } from '../Page.tsx';
import { formatMoment, usageRightLabels } from '../words.ts';
import { PictureDialog } from './PictureDialog.tsx';

/** Where one of a story's pictures is read from, made from ids alone. */
const pictureSource = (storyId: string, pictureId: string) =>
  `${apiBasePath}${getStoryPicture.path
    .replace(':storyId', encodeURIComponent(storyId))
    .replace(':pictureId', encodeURIComponent(pictureId))}`;

type Asking =
  | { kind: 'add' }
  | { kind: 'change'; picture: StoryPicture }
  | { kind: 'remove'; picture: StoryPicture };

function Shown({ story, picture }: { story: Story; picture: StoryPicture }) {
  const names = picture.consentIds.map(
    (id) => story.consents.find((consent) => consent.id === id)?.personName ?? 'No name on record',
  );
  return (
    <div className="flex min-w-0 flex-col gap-2 text-sm text-muted">
      {picture.caption !== '' && <p className="text-body text-ink">{picture.caption}</p>}
      <p>
        <span className="font-medium text-ink">What it shows:</span> {picture.altText}
      </p>
      {picture.credit !== '' && <p>Credit: {picture.credit}</p>}
      <p>{usageRightLabels[picture.usageRight]}.</p>
      {picture.showsPeople && <p>Can be recognised: {names.join(', ')}</p>}
      {!picture.agreed && picture.removedAt === null && (
        <p>
          <Tag tone="warning">Someone in it has not agreed</Tag>
        </p>
      )}
    </div>
  );
}

/** A story's pictures, what each says it shows and who is in it, with what a member can do to them. */
export function StoryPictures({
  story,
  manage,
  onSaved,
}: {
  story: Story;
  manage: boolean;
  onSaved: (story: Story) => void;
}) {
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = () => {
    setAsking(null);
  };
  const saved = (next: Story) => {
    onSaved(next);
    close();
  };
  const draft = story.state === 'draft';
  return (
    <Section title="Pictures">
      {story.pictures.length === 0 && (
        <p className="text-body text-muted">
          {draft ? 'No pictures yet. A story can be published without one.' : 'No pictures.'}
        </p>
      )}
      <ul role="list" className="grid gap-6 md:grid-cols-2">
        {story.pictures.map((picture, index) => (
          <li
            key={picture.id}
            className="flex min-w-0 flex-col gap-3 rounded-md border border-divider p-4"
          >
            {picture.removedAt === null ? (
              <img
                src={pictureSource(story.id, picture.id)}
                alt={picture.altText}
                className="max-h-80 w-full rounded-sm object-contain"
              />
            ) : (
              <p className="text-body text-ink">
                Taken away {formatMoment(picture.removedAt)}. Its file is deleted.
              </p>
            )}
            <Shown story={story} picture={picture} />
            {manage && picture.removedAt === null && (
              <div className="flex flex-wrap gap-2">
                {draft && (
                  <Button
                    onClick={() => {
                      setAsking({ kind: 'change', picture });
                    }}
                  >
                    Change <span className="sr-only">picture {String(index + 1)}</span>
                  </Button>
                )}
                <Button
                  onClick={() => {
                    setAsking({ kind: 'remove', picture });
                  }}
                >
                  Take away <span className="sr-only">picture {String(index + 1)}</span>
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {manage && draft && story.pictures.length < MAX_STORY_PICTURES && (
        <div>
          <Button
            onClick={() => {
              setAsking({ kind: 'add' });
            }}
          >
            Add a picture
          </Button>
        </div>
      )}
      {asking?.kind === 'add' && <PictureDialog story={story} onSaved={saved} onClose={close} />}
      {asking?.kind === 'change' && (
        <PictureDialog story={story} picture={asking.picture} onSaved={saved} onClose={close} />
      )}
      {asking?.kind === 'remove' && (
        <ConfirmDialog
          title="Take this picture away?"
          description={
            draft
              ? 'The picture and its words are removed from the draft, and its file is deleted. You cannot undo this.'
              : 'It comes off the published story at once and its file is deleted. The story stays up. You cannot undo this.'
          }
          submit="Take away"
          tone="danger"
          onClose={close}
          action={async () => {
            saved(
              await call(removeStoryPicture, {
                params: { storyId: story.id, pictureId: asking.picture.id },
              }),
            );
          }}
        />
      )}
    </Section>
  );
}
