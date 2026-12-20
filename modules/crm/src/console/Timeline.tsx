// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A record's timeline, newest first, and for a member who may change
// records a form to write down a note, call, meeting or email by hand
// (issue 283). The time is read in the funder's own zone, and what was
// recorded goes to the top of the list at once.

import { call } from '@pixel-scientists/domain/api';
import { moduleOn } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  DataTable,
  FormField,
  hasPermission,
  Input,
  Link,
  LongText,
  Panel,
  RadioGroup,
  Textarea,
  useCan,
  useLoad,
  useSession,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useRef, useState } from 'react';
import type { SubmitEvent } from 'react';

import {
  INTERACTION_SUMMARY_MAX,
  manualInteractionKinds,
  recordInteraction,
  type Interaction,
  type TimelinePage,
} from '../contracts/index.ts';
import { emailPath } from './emails/api.ts';
import { toolsOn } from './Gate.tsx';
import { loadTimeline } from './loaders.ts';
import { formatMoment, interactionWords, moduleWords } from './words.ts';

/**
 * The page of the record an item names, when its tool is on and the member
 * may open it. Everything else shows its kind and time with no link.
 */
export function sourcePath(
  item: Interaction,
  session: { permissions: readonly string[] },
): string | null {
  const { source } = item;
  if (source === null || !moduleOn(source.module, toolsOn(session).includes(source.module))) {
    return null;
  }
  return source.entityType === 'grants.application' &&
    hasPermission(session, 'grants.applications.read')
    ? `/submissions/${source.entityId}`
    : null;
}

type ManualKind = (typeof manualInteractionKinds)[number];

const kindHints: Record<ManualKind, string> = {
  note: 'Something to remember about this record.',
  call: 'A phone or video call.',
  meeting: 'A meeting or a visit.',
  email: 'An email you sent or received.',
};

/** A `datetime-local` value, such as 2026-12-07T09:30, as an instant in the zone; null if it is not one. */
export function instantIn(local: string, timeZone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const wall = Date.parse(`${local}:00Z`);
  if (Number.isNaN(wall)) return null;
  const offset = (at: number): number => {
    const parts = new Map(
      new Intl.DateTimeFormat('en-GB', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      })
        .formatToParts(new Date(at))
        .map(({ type, value }) => [type, Number(value)]),
    );
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? 0;
    return (
      Date.UTC(
        get('year'),
        get('month') - 1,
        get('day'),
        get('hour'),
        get('minute'),
        get('second'),
      ) -
      Math.floor(at / 1000) * 1000
    );
  };
  const first = wall - offset(wall);
  return new Date(wall - offset(first)).toISOString();
}

/** Now as a `datetime-local` value in the zone. */
export function localNow(timeZone: string, now = new Date()): string {
  const parts = new Map(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value]),
  );
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

/** The form that writes down a note, call, meeting or email. */
function RecordForm({
  partyId,
  onRecorded,
  onCancel,
}: {
  partyId: string;
  onRecorded: (item: Interaction) => void;
  onCancel: () => void;
}) {
  const zone = useTenantTimeZone();
  const [kind, setKind] = useState<ManualKind>('note');
  const [when, setWhen] = useState(() => localNow(zone));
  const [summary, setSummary] = useState('');
  const [errors, setErrors] = useState<{ when?: string; summary?: string }>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const key = useRef(crypto.randomUUID());

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const occurredAt = instantIn(when, zone);
    const found = {
      ...(occurredAt === null ? { when: 'Enter the date and time it happened.' } : {}),
      ...(occurredAt !== null && Date.parse(occurredAt) > Date.now() + 60_000
        ? { when: 'Enter a time that has already happened.' }
        : {}),
      ...(summary.trim() === '' ? { summary: 'Write what happened.' } : {}),
    };
    setErrors(found);
    if (Object.keys(found).length > 0 || occurredAt === null) return;
    setPending(true);
    setProblem(null);
    try {
      const item = await call(
        recordInteraction,
        { params: { partyId }, body: { kind, occurredAt, summary } },
        { idempotencyKey: key.current },
      );
      key.current = crypto.randomUUID();
      onRecorded(item);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      aria-label="Record on the timeline"
      onSubmit={(event) => {
        void submit(event);
      }}
      className="flex max-w-xl flex-col gap-4"
    >
      {problem !== null && (
        <p role="alert" className="font-medium text-danger">
          {problem}
        </p>
      )}
      <RadioGroup
        legend="What was it?"
        name="kind"
        value={kind}
        onValueChange={(value) => {
          setKind(value as ManualKind);
        }}
        options={manualInteractionKinds.map((value) => ({
          value,
          label: interactionWords[value],
          hint: kindHints[value],
        }))}
      />
      <FormField id="interactionWhen" label="When it happened" error={errors.when}>
        <Input
          type="datetime-local"
          value={when}
          max={localNow(zone)}
          onChange={(event) => {
            setWhen(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="interactionSummary"
        label="What happened"
        hint="Colleagues who can open this record will read it. Keep to what they need to know."
        error={errors.summary}
      >
        <Textarea
          value={summary}
          maxLength={INTERACTION_SUMMARY_MAX}
          rows={5}
          onChange={(event) => {
            setSummary(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          {pending ? 'Saving…' : 'Save to the timeline'}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function Items({
  partyId,
  first,
  recorded,
}: {
  partyId: string;
  first: TimelinePage;
  /** Items recorded on this page since it loaded, newest first. */
  recorded: readonly Interaction[];
}) {
  const { state } = useSession();
  const [older, setItems] = useState(first.interactions);
  const shown = new Set(recorded.map(({ id }) => id));
  const items = [...recorded, ...older.filter(({ id }) => !shown.has(id))];
  const [cursor, setCursor] = useState(first.nextCursor);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function more() {
    if (cursor === null || pending) return;
    setPending(true);
    try {
      const page = await loadTimeline(partyId, cursor);
      setItems([...older, ...page.interactions]);
      setCursor(page.nextCursor);
      setProblem(null);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    } finally {
      setPending(false);
    }
  }

  const columns: readonly Column<Interaction>[] = [
    {
      key: 'when',
      header: 'When',
      rowHeader: true,
      cell: (item) => formatMoment(item.occurredAt),
    },
    { key: 'kind', header: 'What happened', cell: (item) => interactionWords[item.kind] },
    { key: 'source', header: 'Tool', cell: (item) => moduleWords(item.module) },
    {
      key: 'details',
      header: 'Details',
      cell: (item) => {
        const path = state.status === 'ready' ? sourcePath(item, state.session) : null;
        return (
          <div className="flex min-w-48 max-w-prose flex-col gap-1 whitespace-normal">
            {item.summary !== null && (
              <LongText as="span" lines={3} label="this entry">
                {item.summary}
              </LongText>
            )}
            {path !== null && <Link to={path}>Open the application</Link>}
            {item.loggedEmailId !== null && (
              <Link to={emailPath(item.loggedEmailId)}>Read the email</Link>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <>
      <DataTable
        caption="Timeline of this record"
        captionHidden
        columns={columns}
        rows={items}
        rowKey={(item) => item.id}
        empty={
          <p className="text-muted">
            Nothing has happened with this record yet. Applications, decisions and the notes, calls
            and meetings your team records appear here.
          </p>
        }
      />
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {cursor !== null && (
        <div>
          <Button onClick={() => void more()} aria-disabled={pending || undefined}>
            Show more of the timeline
          </Button>
        </div>
      )}
    </>
  );
}

/**
 * What has happened with a record, newest first. Another tool's items hold
 * only what the timeline carries. A member who may change records can add
 * a note, call, meeting or email while the record is active.
 */
export function Timeline({ partyId, active }: { partyId: string; active: boolean }) {
  const { state, retry } = useLoad(loadTimeline, partyId);
  const may = useCan('crm.records.manage') && active;
  const [recording, setRecording] = useState(false);
  const [recorded, setRecorded] = useState<readonly Interaction[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  return (
    <Panel
      title="Timeline"
      actions={
        may && !recording ? (
          <Button
            onClick={() => {
              setSaid(null);
              setRecording(true);
            }}
          >
            Add a note, call or meeting
          </Button>
        ) : undefined
      }
    >
      <p role="status" className="text-body font-medium empty:hidden">
        {said}
      </p>
      {recording && (
        <RecordForm
          partyId={partyId}
          onRecorded={(item) => {
            setRecorded([item, ...recorded]);
            setRecording(false);
            setSaid(`${interactionWords[item.kind]} saved to the timeline.`);
          }}
          onCancel={() => {
            setRecording(false);
          }}
        />
      )}
      <WhenLoaded state={state} label="Loading the timeline" retry={retry}>
        {(first) => <Items partyId={partyId} first={first} recorded={recorded} />}
      </WhenLoaded>
    </Panel>
  );
}
