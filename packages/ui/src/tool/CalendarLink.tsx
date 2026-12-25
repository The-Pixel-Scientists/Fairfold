// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Making and stopping a member's own calendar link (ADR 0093), on their
// account page in the console and in the portal. The address is a secret and
// shown once. It is copied into a calendar app and never followed: a
// `webcal:` link would send it unencrypted.

import { calendarParts } from '@pixel-scientists/domain/calendar';
import { LANGUAGE, moduleOn } from '@pixel-scientists/domain/platform';
import type { App } from '@pixel-scientists/domain/platform';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import {
  asProblem,
  Button,
  CopyButton,
  Disclosure,
  formatUkTime,
  hasPermission,
  Notice,
  useSession,
  useTenantTimeZone,
} from '../index.ts';
import { ConfirmDialog } from './Page.tsx';

interface Link {
  readonly madeAt: string;
  readonly readAt: string | null;
}

export interface CalendarLinkProps {
  /** What it holds for this member, from `useCalendarParts`. */
  parts: readonly string[];
  load: () => Promise<{ readonly link: Link | null }>;
  /** Makes one, which stops any before it. */
  make: () => Promise<{ readonly address: string; readonly link: Link }>;
  stop: () => Promise<unknown>;
}

/** What the caller's link can hold in this app, in words. Nothing where no tool they use has dates. */
export function useCalendarParts(app: App): readonly string[] {
  const { state } = useSession();
  if (state.status !== 'ready') return [];
  const { session } = state;
  return calendarParts
    .filter(
      (part) =>
        part.app === app &&
        moduleOn(part.module, session.modules?.includes(part.module)) &&
        hasPermission(session, part.permission),
    )
    .map(({ words }) => words);
}

const listed = new Intl.ListFormat(LANGUAGE, { type: 'conjunction' });

const FAILED = 'Something went wrong. Try again.';

const how: readonly { readonly app: string; readonly steps: string }[] = [
  {
    app: 'Google Calendar',
    steps:
      'On a computer, find Other calendars on the left, choose the plus sign, then From URL, and paste the address.',
  },
  {
    app: 'Outlook',
    steps: 'In the calendar, choose Add calendar, then Subscribe from web, and paste the address.',
  },
  {
    app: 'Apple Calendar',
    steps:
      'On a Mac, choose File, then New Calendar Subscription. On an iPhone, open Calendars, then Add Calendar, then Add Subscription Calendar. Paste the address.',
  },
];

function Directions() {
  return (
    <Disclosure label="How to add it to your calendar">
      <dl className="flex max-w-prose flex-col gap-3 text-body text-ink">
        {how.map(({ app, steps }) => (
          <div key={app}>
            <dt className="font-semibold">{app}</dt>
            <dd>{steps}</dd>
          </div>
        ))}
      </dl>
    </Disclosure>
  );
}

/** The address, this once. */
function NewAddress({ address }: { address: string }) {
  return (
    <Notice tone="success" title="Your calendar link is ready">
      <p>
        Copy this address now. It is not shown again. Anyone who has it can read these dates, so
        keep it to yourself.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 basis-60 rounded-sm bg-sunken px-2 py-1 text-sm break-all text-ink">
          {address}
        </code>
        <CopyButton what="calendar address" value={address} />
      </div>
    </Notice>
  );
}

const dialogs = {
  replace: {
    title: 'Make a new address?',
    description:
      'The address you have now stops working. Any calendar using it has to be given the new one.',
    submit: 'Make a new address',
    tone: 'primary',
  },
  stop: {
    title: 'Stop your calendar link?',
    description:
      'Calendars that use it can no longer read your dates. What they have already may stay until you remove the calendar there.',
    submit: 'Stop the link',
    tone: 'danger',
  },
} as const;

export function CalendarLink({ parts, load, make, stop }: CalendarLinkProps) {
  const zone = useTenantTimeZone();
  const [link, setLink] = useState<Link | null>();
  const [address, setAddress] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState<keyof typeof dialogs | null>(null);
  const [said, setSaid] = useState('');

  useEffect(() => {
    let current = true;
    load().then(
      (found) => {
        if (current) setLink(found.link);
      },
      (error: unknown) => {
        if (current) setFailed(asProblem(error)?.detail ?? FAILED);
      },
    );
    return () => {
      current = false;
    };
    // The page passes a new function each time it draws; only trying again reads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  async function makeOne() {
    const made = await make();
    setAddress(made.address);
    setLink(made.link);
    setSaid('');
  }

  async function first() {
    if (pending) return;
    setPending(true);
    setFailed(null);
    try {
      await makeOne();
    } catch (error) {
      setFailed(asProblem(error)?.detail ?? FAILED);
    } finally {
      setPending(false);
    }
  }

  const ask = (which: keyof typeof dialogs, label: string): ReactNode => (
    <Button
      onClick={() => {
        setAsking(which);
      }}
    >
      {label}
    </Button>
  );

  return (
    <div className="flex flex-col items-start gap-4">
      <p className="max-w-prose text-body text-ink">
        {`Your calendar can show ${listed.format(parts)}, and follow them when they change. It gets only what is still to come, and never the name of anyone a record is about. How often it looks again is up to your calendar: some take a day.`}
      </p>
      {address !== null && <NewAddress address={address} />}
      {link !== undefined && link !== null && (
        <>
          <p className="text-body text-ink">
            {`You made this link on ${formatUkTime(link.madeAt, zone)}. `}
            {link.readAt === null
              ? 'No calendar has read it yet.'
              : `A calendar last read it on ${formatUkTime(link.readAt, zone)}.`}
          </p>
          <div className="flex flex-wrap gap-3">
            {ask('replace', 'Make a new address')}
            {ask('stop', 'Stop the link')}
          </div>
        </>
      )}
      {link === null && (
        <Button aria-disabled={pending || undefined} onClick={() => void first()}>
          Make a calendar link
        </Button>
      )}
      <Directions />
      {failed !== null && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-body text-danger">
            {failed}
          </p>
          {link === undefined && (
            <Button
              onClick={() => {
                setFailed(null);
                setAttempt((count) => count + 1);
              }}
            >
              Try again
            </Button>
          )}
        </div>
      )}
      <p role="status" className="text-body font-medium text-success empty:hidden">
        {said}
      </p>
      {asking !== null && (
        <ConfirmDialog
          {...dialogs[asking]}
          onClose={() => {
            setAsking(null);
          }}
          action={async () => {
            if (asking === 'replace') {
              await makeOne();
            } else {
              await stop();
              setLink(null);
              setAddress(null);
              setSaid('Your calendar link has stopped.');
            }
            setAsking(null);
          }}
        />
      )}
    </div>
  );
}
