// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { EventForm } from './EventForm.tsx';
import { loadEventChoices } from './loaders.ts';
import { Gate } from './Page.tsx';
import { ENGAGE_PATH, EVENTS_PATH } from './paths.ts';

function NewEvent() {
  const { state, retry } = useLoad(loadEventChoices);
  return (
    <WhenLoaded state={state} label="Loading programmes and forms" retry={retry}>
      {(choices) => <EventForm choices={choices} />}
    </WhenLoaded>
  );
}

export default function NewEventPage() {
  return (
    <Gate permission="engage.events.manage" title="New event">
      <PageHeader
        breadcrumbs={[
          { label: 'Communications', to: ENGAGE_PATH },
          { label: 'Events', to: EVENTS_PATH },
          { label: 'New event' },
        ]}
        title="New event"
        description="Make the event first. Then record who you invited, who registered and, afterwards, who came."
      />
      <NewEvent />
    </Gate>
  );
}
