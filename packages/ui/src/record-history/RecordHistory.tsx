// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A record's history (#193): who changed what on it, and when, newest first,
// on the record's own page. It is closed until asked for, so it costs
// nothing until someone wants it, and narrows to one person or one field.
// Values show only where the audit log kept them; only staff are named.

import {
  auditActionLabel,
  auditWordsWereOnRecord,
} from '@pixel-scientists/domain/platform/audit-log';
import type {
  AuditEventPage,
  RecordHistoryQuery,
} from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { Button } from '../Button.tsx';
import { FormField, Select } from '../FormField.tsx';
import { Panel } from '../layout/Panel.tsx';
import { useTenantTimeZone } from '../session/SessionProvider.tsx';
import { actorName, eventCurrency, fieldLabel, formatWhen, valueText } from './words.ts';

type Event = AuditEventPage['events'][number];

export interface RecordHistoryProps {
  /** Reads a page of the record's history. */
  load: (query: RecordHistoryQuery) => Promise<AuditEventPage>;
  /** What the record is, in words, for the empty message: "this grant". */
  what: string;
  /** What it holds, in a sentence, for a record whose history is more than its changes. */
  about?: string;
  /** The currency its amounts are in. Without one they are shown with no sign. */
  currency?: string | undefined;
}

function Change({
  id,
  change,
  currency,
  wasOnRecord,
}: {
  id: string;
  change: Event['changes'][string];
  currency: string | undefined;
  wasOnRecord: boolean;
}) {
  // Only what it said before is kept for personal and free text (ADR 0141).
  if (typeof change.before === 'string' && change.after === undefined) {
    return (
      <li className="text-sm text-ink">
        <span className="font-medium">{fieldLabel(id)}</span>
        {wasOnRecord ? ' changed. It said: ' : ': '}
        <span className="whitespace-pre-line text-muted">{change.before}</span>
      </li>
    );
  }
  const kept = change.before !== undefined || change.after !== undefined;
  return (
    <li className="text-sm text-ink">
      <span className="font-medium">{fieldLabel(id)}</span>
      {kept ? (
        <>
          {': '}
          <span className="text-muted">
            {change.before === undefined ? 'not recorded' : valueText(change.before, id, currency)}
          </span>
          {' to '}
          {change.after === undefined ? 'not recorded' : valueText(change.after, id, currency)}
        </>
      ) : (
        ' changed'
      )}
    </li>
  );
}

function Entry({
  event,
  timeZone,
  currency,
}: {
  event: Event;
  timeZone: string;
  currency: string | undefined;
}) {
  const inCurrency = eventCurrency(event.changes) ?? currency;
  const fields = Object.entries(event.changes);
  return (
    <li className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
      <p className="text-body text-ink">
        <span className="font-medium">{auditActionLabel(event.action)}</span>
        <span className="text-muted"> by {actorName(event.actor)}</span>
      </p>
      <p className="text-sm text-muted">
        <time dateTime={event.occurredAt}>{formatWhen(event.occurredAt, timeZone)}</time>
      </p>
      {fields.length > 0 && (
        <ul role="list" className="flex flex-col gap-0.5">
          {fields.map(([id, change]) => (
            <Change
              key={id}
              id={id}
              change={change}
              currency={inCurrency}
              wasOnRecord={auditWordsWereOnRecord(event.action)}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function HistoryList({ load, what, currency }: RecordHistoryProps) {
  const timeZone = useTenantTimeZone();
  const [by, setBy] = useState('');
  const [field, setField] = useState('');
  const [events, setEvents] = useState<readonly Event[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [problem, setProblem] = useState(false);
  const [people, setPeople] = useState<ReadonlyMap<string, string>>(new Map());
  const [fields, setFields] = useState<readonly string[]>([]);

  const query = useMemo(
    (): RecordHistoryQuery => ({
      ...(by === '' ? {} : { by }),
      ...(field === '' ? {} : { field }),
    }),
    [by, field],
  );

  const learn = useCallback((found: readonly Event[]) => {
    setPeople((known) => {
      const more = new Map(known);
      for (const event of found) {
        if (event.actor.kind === 'staff')
          more.set(event.actor.membershipId, actorName(event.actor));
      }
      return more;
    });
    setFields((known) => [
      ...new Set([...known, ...found.flatMap((event) => Object.keys(event.changes))]),
    ]);
  }, []);

  useEffect(() => {
    let live = true;
    load(query)
      .then((page) => {
        if (!live) return;
        setEvents(page.events);
        setNext(page.nextCursor);
        learn(page.events);
      })
      .catch(() => {
        if (live) setProblem(true);
      });
    return () => {
      live = false;
    };
  }, [load, query, learn]);

  const more = () => {
    if (next === null) return;
    load({ ...query, cursor: next })
      .then((page) => {
        setEvents((shown) => [...(shown ?? []), ...page.events]);
        setNext(page.nextCursor);
        learn(page.events);
      })
      .catch(() => {
        setProblem(true);
      });
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Narrow the history" className="flex flex-wrap gap-4">
        <FormField id="history-by" label="Who" className="w-56">
          <Select
            value={by}
            onChange={(event) => {
              setEvents(null);
              setProblem(false);
              setBy(event.currentTarget.value);
            }}
          >
            <option value="">Anyone</option>
            {[...people].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="history-field" label="What changed" className="w-56">
          <Select
            value={field}
            onChange={(event) => {
              setEvents(null);
              setProblem(false);
              setField(event.currentTarget.value);
            }}
          >
            <option value="">Anything</option>
            {fields
              .filter((id) => id.includes('.'))
              .map((id) => (
                <option key={id} value={id}>
                  {fieldLabel(id)}
                </option>
              ))}
          </Select>
        </FormField>
      </div>
      <p role="status" className="sr-only">
        {events === null ? 'Loading the history' : `${String(events.length)} changes shown`}
      </p>
      {problem ? (
        <p role="alert" className="text-body text-danger">
          We could not read the history. Try again in a few minutes.
        </p>
      ) : events === null ? (
        <p className="text-body text-muted">Loading the history…</p>
      ) : events.length === 0 ? (
        <p className="text-body text-muted">
          {by === '' && field === ''
            ? `Nothing has been recorded about ${what} yet.`
            : 'No changes match. Choose Anyone and Anything to see them all.'}
        </p>
      ) : (
        <ol role="list" className="flex flex-col divide-y divide-divider">
          {events.map((event) => (
            <Entry key={event.id} event={event} timeZone={timeZone} currency={currency} />
          ))}
        </ol>
      )}
      {next !== null && (
        <div>
          <Button variant="secondary" onClick={more}>
            Show older changes
          </Button>
        </div>
      )}
    </div>
  );
}

/** Who changed what on a record, and when, behind a "Show the history" control. */
export function RecordHistory(props: RecordHistoryProps) {
  const [open, setOpen] = useState(false);
  return (
    <Panel
      title="History"
      actions={
        <Button
          aria-expanded={open}
          onClick={() => {
            setOpen((was) => !was);
          }}
        >
          {open ? 'Hide the history' : 'Show the history'}
        </Button>
      }
    >
      {open ? (
        <HistoryList {...props} />
      ) : (
        <p className="text-body text-muted">
          {props.about ?? `Every change to ${props.what}, who made it and when.`}
        </p>
      )}
    </Panel>
  );
}
