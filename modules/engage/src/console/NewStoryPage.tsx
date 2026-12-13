// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader } from '@pixel-scientists/ui';

import { Gate } from './Page.tsx';
import { ENGAGE_PATH, STORIES_PATH } from './paths.ts';
import { StoryForm } from './StoryForm.tsx';

export default function NewStoryPage() {
  return (
    <Gate permission="engage.stories.manage" title="New story">
      <PageHeader
        breadcrumbs={[
          { label: 'Communications', to: ENGAGE_PATH },
          { label: 'Stories', to: STORIES_PATH },
          { label: 'New story' },
        ]}
        title="New story"
        description="Save a draft first. Then record the consent of each person in it before you publish."
      />
      <StoryForm />
    </Gate>
  );
}
