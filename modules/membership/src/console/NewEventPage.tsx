// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { EventForm } from './EventForm.tsx';
import { loadChoices } from './loaders.ts';
import { Gate } from './Page.tsx';
import { EVENTS_PATH, MEMBERSHIP_PATH } from './paths.ts';

function Body() {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) => <EventForm choices={choices} />}
    </WhenLoaded>
  );
}

export default function NewEventPage() {
  return (
    <Gate permission="membership.events.manage" title="Plan an event">
      <PageHeader
        title="Plan an event"
        description="Members see it on the portal as soon as you add it, unless booking is off."
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Events', to: EVENTS_PATH },
          { label: 'Plan an event' },
        ]}
      />
      <Body />
    </Gate>
  );
}
