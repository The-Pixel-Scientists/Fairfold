// SPDX-License-Identifier: AGPL-3.0-or-later

import { CALENDAR_TYPE, calendarFile } from '@pixel-scientists/domain/platform';
import type { CalendarEntry } from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import { Button } from './Button.tsx';
import type { ButtonProps } from './Button.tsx';
import { saveText } from './data/list/useListView.tsx';
import { useRouterContext } from './router/context.ts';
import { resolveAppPath } from './router/paths.ts';

/** A calendar entry whose page is a path in this app. */
export type PageCalendarEntry = Omit<CalendarEntry, 'url'> & { readonly to?: string };

export interface AddToCalendarProps extends Pick<ButtonProps, 'variant' | 'className'> {
  /**
   * What to add. Leave out the name of anyone the record is about: a calendar
   * is often shared, and the entry links to the page that says who.
   */
  entries: readonly PageCalendarEntry[];
  /** What the button says when it adds more than what it sits beside, such as "Add all your shifts to your calendar". */
  label?: string;
  /** What it adds, for someone who hears the button on its own, such as "the shift on Monday 4 January". */
  about?: string;
}

/** Saves a calendar file of what the page shows, which every calendar app opens. Shows nothing when there is nothing to add. */
export function AddToCalendar({
  entries,
  label = 'Add to your calendar',
  about,
  variant,
  className,
}: AddToCalendarProps) {
  const { basePath } = useRouterContext('AddToCalendar');
  const [saved, setSaved] = useState(false);
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        {...(variant === undefined ? {} : { variant })}
        {...(className === undefined ? {} : { className })}
        onClick={() => {
          const { origin, host } = window.location;
          const text = calendarFile(
            entries.map(({ to, ...entry }) => ({
              ...entry,
              ...(to === undefined ? {} : { url: `${origin}${resolveAppPath(basePath, to).href}` }),
            })),
            { host },
          );
          saveText('calendar.ics', text, CALENDAR_TYPE);
          setSaved(true);
        }}
      >
        {label}
        {about !== undefined && <span className="sr-only">{`: ${about}`}</span>}
      </Button>
      <span role="status" className="text-body text-muted empty:hidden">
        {saved ? 'Saved. Open the file to add it.' : ''}
      </span>
    </div>
  );
}
