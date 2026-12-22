// SPDX-License-Identifier: AGPL-3.0-or-later

import { Notice, PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { LinkButton, useParam } from '@pixel-scientists/ui/tool';

import { EventForm } from './EventForm.tsx';
import { loadEventForm } from './loaders.ts';
import { Gate } from './Page.tsx';
import { eventPath, EVENTS_PATH, MEMBERSHIP_PATH } from './paths.ts';

function Body() {
  const { state, retry } = useLoad(loadEventForm, useParam('eventId'));
  return (
    <WhenLoaded state={state} label="Loading the event" retry={retry}>
      {({ event, choices }) => (
        <>
          <PageHeader
            title={`Change ${event.title}`}
            breadcrumbs={[
              { label: 'Membership', to: MEMBERSHIP_PATH },
              { label: 'Events', to: EVENTS_PATH },
              { label: event.title, to: eventPath(event.id) },
              { label: 'Change' },
            ]}
          />
          {event.cancelled ? (
            <Notice tone="warning" title="This event is cancelled">
              <div className="flex flex-col items-start gap-3">
                <p>It cannot be changed. Plan another instead.</p>
                <LinkButton to={eventPath(event.id)}>Back to the event</LinkButton>
              </div>
            </Notice>
          ) : (
            <EventForm event={event} choices={choices} />
          )}
        </>
      )}
    </WhenLoaded>
  );
}

export default function EditEventPage() {
  return (
    <Gate permission="membership.events.manage" title="Change an event">
      <Body />
    </Gate>
  );
}
