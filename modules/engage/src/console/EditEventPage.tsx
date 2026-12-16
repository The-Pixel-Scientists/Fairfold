// SPDX-License-Identifier: AGPL-3.0-or-later

import { Notice, PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { EventForm } from './EventForm.tsx';
import { loadEventForm } from './loaders.ts';
import { Gate, LinkButton, useParam } from './Page.tsx';
import { ENGAGE_PATH, EVENTS_PATH, eventPath } from './paths.ts';

function EditEvent({ eventId }: { eventId: string }) {
  const { state, retry } = useLoad(loadEventForm, eventId);
  return (
    <WhenLoaded state={state} label="Loading the event" retry={retry}>
      {({ event, choices }) => (
        <>
          <PageHeader
            breadcrumbs={[
              { label: 'Communications', to: ENGAGE_PATH },
              { label: 'Events', to: EVENTS_PATH },
              { label: event.title, to: eventPath(event.id) },
              { label: 'Edit' },
            ]}
            title="Edit event"
          />
          {event.cancelledAt === null ? (
            <EventForm event={event} choices={choices} />
          ) : (
            <div className="flex max-w-3xl flex-col gap-4">
              <Notice tone="warning" title="This event has been cancelled">
                A cancelled event stays as it was, with everyone who had registered. Make a new
                event if it is rearranged.
              </Notice>
              <div>
                <LinkButton to={eventPath(event.id)}>Back to event</LinkButton>
              </div>
            </div>
          )}
        </>
      )}
    </WhenLoaded>
  );
}

export default function EditEventPage() {
  return (
    <Gate permission="engage.events.manage" title="Edit event">
      <EditEvent eventId={useParam('eventId')} />
    </Gate>
  );
}
