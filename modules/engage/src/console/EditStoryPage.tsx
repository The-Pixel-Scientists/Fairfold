// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { loadStory } from './loaders.ts';
import { Gate, useParam } from './Page.tsx';
import { ENGAGE_PATH, STORIES_PATH, storyPath } from './paths.ts';
import { StoryForm } from './StoryForm.tsx';

function EditStory({ storyId }: { storyId: string }) {
  const { state, retry } = useLoad(loadStory, storyId);
  return (
    <WhenLoaded state={state} label="Loading the story" retry={retry}>
      {(story) => (
        <>
          <PageHeader
            breadcrumbs={[
              { label: 'Communications', to: ENGAGE_PATH },
              { label: 'Stories', to: STORIES_PATH },
              { label: story.title, to: storyPath(story.id) },
              { label: 'Edit' },
            ]}
            title="Edit story"
          />
          <StoryForm story={story} />
        </>
      )}
    </WhenLoaded>
  );
}

export default function EditStoryPage() {
  return (
    <Gate permission="engage.stories.manage" title="Edit story">
      <EditStory storyId={useParam('storyId')} />
    </Gate>
  );
}
