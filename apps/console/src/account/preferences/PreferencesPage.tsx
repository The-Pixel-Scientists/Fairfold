// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  chooseFormats,
  getCalendarLink,
  makeCalendarLink,
  stopCalendarLink,
} from '@pixel-scientists/domain/auth';
import { FormatsForm, PageHeader } from '@pixel-scientists/ui';
import { CalendarLink, useCalendarParts } from '@pixel-scientists/ui/tool';

import { callApi } from '../../api.ts';
import { Section } from '../security/parts.tsx';
import { OwnNameForm } from './OwnName.tsx';

/** What a member chooses for their own screens. Emails and documents keep the funder's settings. */
export default function PreferencesPage() {
  const dates = useCalendarParts('console');
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Your preferences"
        description="Your name, and what you choose for your own screens."
      />
      <div className="flex max-w-3xl flex-col gap-stack">
        <Section id="name-section" title="Your name">
          <p className="text-body text-muted">
            Colleagues see it beside what you do, such as notes, reviews and approvals.
          </p>
          <OwnNameForm />
        </Section>
        <Section id="formats-section" title="Numbers, dates and times">
          <p className="text-body text-muted">
            Choose the country whose way of writing them you want to see, and to type amounts in.
            Emails and documents keep your organisation&rsquo;s.
          </p>
          <FormatsForm save={(formats) => callApi(chooseFormats, { body: { formats } })} />
        </Section>
        {dates.length > 0 && (
          <Section id="calendar-section" title="Your dates in your own calendar">
            <CalendarLink
              parts={dates}
              load={() => callApi(getCalendarLink, {})}
              make={() => callApi(makeCalendarLink, {})}
              stop={() => callApi(stopCalendarLink, {})}
            />
          </Section>
        )}
      </div>
    </div>
  );
}
