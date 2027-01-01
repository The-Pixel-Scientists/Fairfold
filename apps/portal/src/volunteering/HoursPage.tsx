// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The hours a volunteer gave: a short form to log them, and every entry with
// where it stands. An entry not yet confirmed can be changed or removed, and
// one sent back says why.

import { todayIn } from '@pixel-scientists/domain/platform';
import {
  changeMyHours,
  formatDay,
  hoursText,
  listMyHours,
  logMyHours,
  minutesOf,
  removeMyHours,
} from '@pixel-scientists/volunteers/contracts';
import type { MyHours, MyHoursEntry } from '@pixel-scientists/volunteers/contracts';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Select,
  Tag,
  Textarea,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { AskFirst, Card, Said, OwnScreen, naming, refuseFields, useChange } from '../own/parts.tsx';
import { VolunteerPage } from './parts.tsx';
import type { Change } from '../own/parts.tsx';

const readHours = () => callApi(listMyHours, {});

/** How many entries show at a time. */
const STEP = 20;

const standing: Record<MyHoursEntry['status'], { tone: TagTone; words: string }> = {
  logged: { tone: 'info', words: 'Waiting to be confirmed' },
  confirmed: { tone: 'success', words: 'Confirmed' },
  returned: { tone: 'warning', words: 'Sent back to you' },
};

function HoursForm({
  roles,
  entry,
  onSave,
  onCancel,
}: {
  roles: MyHours['roles'];
  /** The entry being changed; none to log new hours. */
  entry: MyHoursEntry | null;
  onSave: (hours: MyHours, done: string) => void;
  onCancel: () => void;
}) {
  const today = todayIn(useTenantTimeZone());
  const [draft, setDraft] = useState({
    roleId: entry?.role.id ?? (roles.length === 1 ? (roles[0]?.id ?? '') : ''),
    workedOn: entry?.workedOn ?? today,
    hours: entry === null ? '' : String(Math.floor(entry.minutes / 60)),
    minutes: entry === null ? '' : String(entry.minutes % 60),
    note: entry?.note ?? '',
  });
  const set = (key: keyof typeof draft) => (event: { currentTarget: { value: string } }) => {
    setDraft({ ...draft, [key]: event.currentTarget.value });
  };
  const opened = useOpened(entry);
  const form = useSubmit(
    ['roleId', 'workedOn', 'hours', 'note'],
    naming(
      (field) => {
        const name = field.replace(/^body\./, '');
        return name === 'minutes' ? 'hours' : name;
      },
      async () => {
        const minutes = minutesOf(draft.hours, draft.minutes);
        refuseFields([
          ...(draft.roleId === '' ? [{ field: 'roleId', message: 'Choose a role.' }] : []),
          ...(draft.workedOn === '' ? [{ field: 'workedOn', message: 'Enter the day.' }] : []),
          ...(minutes === null || minutes === 0
            ? [{ field: 'hours', message: 'Enter how long as whole hours, minutes or both.' }]
            : []),
        ]);
        const body = {
          roleId: draft.roleId,
          workedOn: draft.workedOn,
          minutes: minutes ?? 0,
          note: draft.note,
        };
        const done = `${hoursText(minutes ?? 0)} on ${formatDay(draft.workedOn)} saved.`;
        onSave(
          entry === null
            ? await callApi(logMyHours, { body })
            : await opened((options) =>
                callApi(changeMyHours, { params: { hoursId: entry.id }, body }, options),
              ),
          done,
        );
      },
    ),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {roles.length > 1 && (
        <FormField id="roleId" label="Role" error={form.errorFor('roleId')}>
          <Select value={draft.roleId} onChange={set('roleId')}>
            <option value="">Choose one</option>
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.title}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <FormField id="workedOn" label="Day" error={form.errorFor('workedOn')}>
        <Input type="date" max={today} value={draft.workedOn} onChange={set('workedOn')} />
      </FormField>
      <div className="flex gap-4">
        <FormField id="hours" label="Hours" error={form.errorFor('hours')}>
          <Input
            inputMode="numeric"
            autoComplete="off"
            className="max-w-24"
            value={draft.hours}
            onChange={set('hours')}
          />
        </FormField>
        <FormField id="minutes" label="Minutes">
          <Input
            inputMode="numeric"
            autoComplete="off"
            className="max-w-24"
            value={draft.minutes}
            onChange={set('minutes')}
          />
        </FormField>
      </div>
      <FormField id="note" label="What you did (optional)" error={form.errorFor('note')}>
        <Textarea rows={3} maxLength={500} value={draft.note} onChange={set('note')} />
      </FormField>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button
          type="submit"
          variant="primary"
          className="w-full sm:w-auto"
          aria-disabled={form.pending || undefined}
        >
          {entry === null ? 'Log hours' : 'Save and send again'}
        </Button>
        {entry !== null && (
          <Button className="w-full sm:w-auto" onClick={onCancel}>
            Leave them as they are
          </Button>
        )}
      </div>
    </form>
  );
}

function Entry({
  entry,
  change,
  onChange,
}: {
  entry: MyHoursEntry;
  change: Change<MyHours>;
  onChange: () => void;
}) {
  const { tone, words } = standing[entry.status];
  const what = `${hoursText(entry.minutes)} on ${formatDay(entry.workedOn)}`;
  return (
    <Card>
      <div className="flex flex-col items-start gap-1">
        <h3 className="text-body font-semibold text-ink">{what}</h3>
        <p className="text-body text-ink [overflow-wrap:anywhere]">
          {entry.fromShift ? `${entry.role.title}, from a shift` : entry.role.title}
        </p>
        {entry.note !== '' && (
          <p className="max-w-prose whitespace-pre-line text-body text-muted">{entry.note}</p>
        )}
        <Tag tone={tone}>{words}</Tag>
        {entry.status === 'returned' && entry.returnNote !== '' && (
          <p className="max-w-prose whitespace-pre-line text-body text-ink">{entry.returnNote}</p>
        )}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button className="w-full sm:w-auto" onClick={onChange}>
          Change <span className="sr-only">{what}</span>
        </Button>
        <AskFirst
          label="Remove"
          about={what}
          title="Remove these hours?"
          description={`We will no longer have a record of ${what}.`}
          confirm="Remove hours"
          keep="Keep them"
          pending={change.pending}
          action={() =>
            change.run(
              () => callApi(removeMyHours, { params: { hoursId: entry.id } }),
              `${what} removed.`,
            )
          }
        />
      </div>
    </Card>
  );
}

function Confirmed({ entry }: { entry: MyHoursEntry }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3">
      <div className="flex min-w-0 flex-col">
        <p className="text-body text-ink [overflow-wrap:anywhere]">
          <span className="font-semibold">{formatDay(entry.workedOn)}</span>
          {`, ${entry.role.title}`}
        </p>
        {entry.note !== '' && (
          <p className="max-w-prose whitespace-pre-line text-sm text-muted">{entry.note}</p>
        )}
      </div>
      <p className="text-body text-ink tabular-nums">{hoursText(entry.minutes)}</p>
    </li>
  );
}

function Hours({ first }: { first: MyHours }) {
  const change = useChange(first);
  const [changing, setChanging] = useState<MyHoursEntry | null>(null);
  // A new form each time one is saved, so the next starts empty.
  const [round, setRound] = useState(0);
  const [limit, setLimit] = useState(STEP);
  const { roles, entries, minutes, minutesWaiting } = change.data;
  // Hours still to be confirmed can be changed. The rest are only to read.
  const toDo = entries.filter(({ status }) => status !== 'confirmed');
  const confirmed = entries.filter(({ status }) => status === 'confirmed');
  if (roles.length === 0 && entries.length === 0) {
    return (
      <p className="max-w-prose text-body text-ink">
        You can log hours here once you have started in a role.
      </p>
    );
  }
  return (
    <>
      <Said said={change.said} />
      {(roles.length > 0 || changing !== null) && (
        <Block title={changing === null ? 'Log hours' : 'Change these hours'}>
          <HoursForm
            key={`${changing?.id ?? 'new'}:${String(round)}`}
            roles={roles}
            entry={changing}
            onSave={(hours, done) => {
              setChanging(null);
              setRound(round + 1);
              void change.run(() => Promise.resolve(hours), done);
            }}
            onCancel={() => {
              setChanging(null);
            }}
          />
        </Block>
      )}
      <Block title="Hours so far">
        <p className="text-body text-ink">
          {minutesWaiting > 0
            ? `${hoursText(minutes)} confirmed, and ${hoursText(minutesWaiting)} waiting.`
            : `${hoursText(minutes)} confirmed.`}
        </p>
        {entries.length > 0 && (
          <>
            {toDo.length > 0 && (
              <ul role="list" className="flex flex-col gap-4">
                {toDo.map((entry) => (
                  <Entry
                    key={entry.id}
                    entry={entry}
                    change={change}
                    onChange={() => {
                      setChanging(entry);
                      window.scrollTo({ top: 0 });
                    }}
                  />
                ))}
              </ul>
            )}
            {confirmed.length > 0 && (
              <ul
                role="list"
                className="flex flex-col divide-y divide-divider border-y border-divider"
              >
                {confirmed.slice(0, limit).map((entry) => (
                  <Confirmed key={entry.id} entry={entry} />
                ))}
              </ul>
            )}
          </>
        )}
        {confirmed.length > limit && (
          <div className="flex flex-col items-start gap-3">
            <p role="status" className="text-body text-muted">
              {`Showing ${String(limit)} of ${String(confirmed.length)} confirmed`}
            </p>
            <Button
              className="w-full sm:w-auto"
              onClick={() => {
                setLimit(limit + STEP);
              }}
            >
              Show earlier hours
            </Button>
          </div>
        )}
      </Block>
    </>
  );
}

function MyHoursView() {
  const { read, retry } = useRead(readHours);
  return (
    <VolunteerPage title="Your hours" read={read} retry={retry}>
      {(hours) => <Hours first={hours} />}
    </VolunteerPage>
  );
}

export default function HoursPage() {
  return (
    <OwnScreen>
      <MyHoursView />
    </OwnScreen>
  );
}
