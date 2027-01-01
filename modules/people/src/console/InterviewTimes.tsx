// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Interview times: made in a row for a day, booked by staff or chosen by
// candidates on the portal, and who came recorded afterwards. The API answers
// each change with the vacancy's whole list.

import { call } from '@pixel-scientists/domain/api';
import { addDays, instantAt, localAt, todayIn } from '@pixel-scientists/domain/platform';
import {
  AddToCalendar,
  Button,
  Checkbox,
  DataTable,
  Notice,
  SaidNotice,
  Tag,
  useCan,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  None,
  ChoiceField,
  chosen,
  ConfirmDialog,
  counted,
  FormDialog,
  named,
  naming,
  refuseFields,
  TextField,
  topField,
  typedNumber,
  useOpened,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addInterviews,
  bookInterview,
  changeInterview,
  formatInterview,
  interviewEntry,
  peopleMessages,
  recordInterview,
  removeInterview,
} from '../contracts/index.ts';
import type { Slot, SlotList, Vacancy } from '../contracts/index.ts';
import { vacancyPath } from './paths.ts';
import { slotColumns } from './tables.tsx';
import { candidateName } from './words.ts';

interface DialogProps {
  timeZone: string;
  onSaved: (list: SlotList) => void;
  onClose: () => void;
}

/** The instant a day and a time name in the organisation's zone, or a refusal beside the box. */
function instantOf(timeZone: string, value: string, field: string): string {
  const instant = value === '' ? null : instantAt(timeZone, value);
  if (instant === null) refuseFields([{ field, message: peopleMessages.startsAt }]);
  return instant?.toISOString() ?? '';
}

export function AddTimesDialog({
  vacancy,
  timeZone,
  onSaved,
  onClose,
}: DialogProps & { vacancy: Vacancy }) {
  const stages = vacancy.stages.filter(({ kind }) => kind === 'interview');
  const [draft, setDraft] = useState(() => ({
    stageId: stages.length === 1 ? (stages[0]?.id ?? '') : '',
    startsAt: `${addDays(todayIn(timeZone), 7)}T09:30`,
    minutes: '45',
    gap: '15',
    count: '6',
    place: '',
  }));
  const set = (key: keyof typeof draft) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  const form = useSubmit(
    ['stageId', 'startsAt', 'minutes', 'gap', 'count', 'place'],
    naming(topField, async () => {
      onSaved(
        await call(addInterviews, {
          params: { vacancyId: vacancy.id },
          body: {
            stageId: chosen('stageId', draft.stageId, peopleMessages.stage),
            startsAt: instantOf(timeZone, draft.startsAt, 'startsAt'),
            minutes: typedNumber(draft.minutes),
            gap: typedNumber(draft.gap),
            count: typedNumber(draft.count),
            place: draft.place,
          },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title="Add interview times"
      description="They follow one another through the day. Candidates at this stage can choose one on the portal, or you can book them in."
      submit="Add times"
      form={form}
      onClose={onClose}
    >
      {stages.length > 1 && (
        <ChoiceField
          form={form}
          id="stageId"
          label="Stage"
          value={draft.stageId}
          onChange={set('stageId')}
          options={named(stages)}
        />
      )}
      <TextField
        form={form}
        id="startsAt"
        type="datetime-local"
        label="First interview starts"
        className="max-w-64"
        value={draft.startsAt}
        onChange={set('startsAt')}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          form={form}
          id="minutes"
          type="number"
          label="Minutes each"
          value={draft.minutes}
          onChange={set('minutes')}
        />
        <TextField
          form={form}
          id="gap"
          type="number"
          label="Minutes between"
          value={draft.gap}
          onChange={set('gap')}
        />
        <TextField
          form={form}
          id="count"
          type="number"
          label="How many"
          value={draft.count}
          onChange={set('count')}
        />
      </div>
      <TextField
        form={form}
        id="place"
        label="Where (optional)"
        hint="An address or how to join a call. Candidates see it once they have a time."
        value={draft.place}
        onChange={set('place')}
      />
    </FormDialog>
  );
}

function ChangeTimeDialog({ slot, timeZone, onSaved, onClose }: DialogProps & { slot: Slot }) {
  const [draft, setDraft] = useState(() => ({
    startsAt: localAt(timeZone, new Date(slot.startsAt)),
    minutes: String((Date.parse(slot.endsAt) - Date.parse(slot.startsAt)) / 60_000),
    place: slot.place,
  }));
  const opened = useOpened(slot);
  const set = (key: keyof typeof draft) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  const form = useSubmit(
    ['startsAt', 'minutes', 'place'],
    naming(topField, async () => {
      onSaved(
        await opened((options) =>
          call(
            changeInterview,
            {
              params: { slotId: slot.id },
              body: {
                startsAt: instantOf(timeZone, draft.startsAt, 'startsAt'),
                minutes: typedNumber(draft.minutes),
                place: draft.place,
              },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog title="Change this time" submit="Save" form={form} onClose={onClose}>
      <TextField
        form={form}
        id="startsAt"
        type="datetime-local"
        label="Starts"
        className="max-w-64"
        value={draft.startsAt}
        onChange={set('startsAt')}
      />
      <TextField
        form={form}
        id="minutes"
        type="number"
        label="Minutes"
        value={draft.minutes}
        onChange={set('minutes')}
      />
      <TextField
        form={form}
        id="place"
        label="Where (optional)"
        value={draft.place}
        onChange={set('place')}
      />
    </FormDialog>
  );
}

function BookDialog({
  slot,
  waiting,
  timeZone,
  onSaved,
  onClose,
}: DialogProps & { slot: Slot; waiting: SlotList['waiting'] }) {
  const [candidateId, setCandidateId] = useState('');
  const [tell, setTell] = useState(true);
  const form = useSubmit(
    ['candidateId'],
    naming(topField, async () => {
      onSaved(
        await call(bookInterview, {
          params: { slotId: slot.id },
          body: {
            candidateId: chosen('candidateId', candidateId, 'Choose a candidate.'),
            tell,
          },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title="Book someone in"
      description={formatInterview(slot, timeZone)}
      submit="Book in"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="candidateId"
        label="Candidate"
        value={candidateId}
        onChange={setCandidateId}
        options={waiting.map((one) => ({ value: one.id, label: candidateName(one) }))}
      />
      <Checkbox
        label="Email them that there is news about their application"
        checked={tell}
        onCheckedChange={setTell}
      />
    </FormDialog>
  );
}

type Asking =
  | { kind: 'change' | 'book' | 'free' | 'remove'; slot: Slot }
  | { kind: 'outcome'; slot: Slot; came: boolean };

/** Times with what can be done to each, for one vacancy or for every one to come. */
export function InterviewTimes({
  list,
  now,
  onSaved,
  empty,
}: {
  list: SlotList;
  /** When the page read the list, which says which interviews have started. */
  now: number;
  onSaved: (list: SlotList) => void;
  empty: string;
}) {
  const manage = useCan('people.candidates.manage');
  const [asking, setAsking] = useState<Asking | null>(null);
  const opened = useOpened(null);
  const [said, setSaid] = useState('');
  const { timeZone } = list;
  const close = () => {
    setAsking(null);
  };
  const saved = (words: string) => (next: SlotList) => {
    onSaved(next);
    setSaid(words);
    setAsking(null);
  };
  const button = (label: string, slot: Slot, to: Asking) => (
    <Button
      variant={to.kind === 'remove' ? 'dangerOutline' : 'secondary'}
      onClick={() => {
        opened.again(slot);
        setAsking(to);
      }}
    >
      {label} <span className="sr-only">{formatInterview(slot, timeZone)}</span>
    </Button>
  );
  const waitingFor = (slot: Slot) =>
    list.waiting.filter(({ stageId }) => stageId === slot.stage.id);
  const actions = (row: Slot) => {
    const started = Date.parse(row.startsAt) <= now;
    if (row.candidate === null) {
      return (
        <>
          {!started &&
            waitingFor(row).length > 0 &&
            button('Book in', row, { kind: 'book', slot: row })}
          {!started && button('Change', row, { kind: 'change', slot: row })}
          {button('Remove', row, { kind: 'remove', slot: row })}
        </>
      );
    }
    if (!started) return button('Take off', row, { kind: 'free', slot: row });
    return (
      <>
        {row.outcome !== 'came' && button('Came', row, { kind: 'outcome', slot: row, came: true })}
        {row.outcome !== 'missed' &&
          button('Did not come', row, { kind: 'outcome', slot: row, came: false })}
      </>
    );
  };
  const columns: readonly Column<Slot>[] = [
    ...slotColumns(timeZone),
    {
      key: 'outcome',
      header: 'Who came',
      cell: (row) =>
        row.outcome === null ? (
          row.candidate === null ? (
            <None words="Nobody booked" />
          ) : Date.parse(row.endsAt) <= now ? (
            <Tag tone="warning">To record</Tag>
          ) : (
            'Not yet'
          )
        ) : (
          <Tag tone={row.outcome === 'came' ? 'success' : 'warning'}>
            {row.outcome === 'came' ? 'Came' : 'Did not come'}
          </Tag>
        ),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: Slot) => <span className="flex flex-wrap gap-2">{actions(row)}</span>,
          },
        ]
      : []),
  ];
  const booked = list.slots.filter(
    ({ candidate, startsAt }) => candidate !== null && Date.parse(startsAt) > now,
  );
  const slot = asking?.slot;
  const who =
    slot?.candidate === null || slot === undefined ? 'They' : candidateName(slot.candidate);
  return (
    <div className="flex flex-col gap-4">
      <SaidNotice>{said}</SaidNotice>
      {list.truncated === true && (
        <Notice tone="warning" title="This list is cut short">
          There are more interview times, or more candidates with no time yet, than this page lists.
          Open one vacancy to see its own.
        </Notice>
      )}
      {list.waiting.length > 0 && (
        <Notice
          tone="warning"
          title={`${counted(list.waiting.length, 'candidate has', 'candidates have')} no time yet`}
        >
          {list.waiting.map(candidateName).slice(0, 12).join(', ')}
          {list.waiting.length > 12 && ' and others'}
        </Notice>
      )}
      <DataTable
        caption="Interview times"
        captionHidden
        columns={columns}
        rows={list.slots}
        rowKey={(row) => row.id}
        empty={<p className="text-body text-muted">{empty}</p>}
      />
      {booked.length > 0 && (
        <div className="flex flex-col gap-2">
          <AddToCalendar
            label="Add the booked interviews to your calendar"
            entries={booked.map((row) => interviewEntry(row, vacancyPath(row.vacancy.id)))}
          />
          <p className="text-sm text-muted">
            Your calendar gets the job, not the candidate’s name.
          </p>
        </div>
      )}
      {asking?.kind === 'change' && (
        <ChangeTimeDialog
          slot={asking.slot}
          timeZone={timeZone}
          onSaved={saved('The time is changed.')}
          onClose={close}
        />
      )}
      {asking?.kind === 'book' && (
        <BookDialog
          slot={asking.slot}
          waiting={waitingFor(asking.slot)}
          timeZone={timeZone}
          onSaved={saved('They are booked in.')}
          onClose={close}
        />
      )}
      {asking?.kind === 'free' && (
        <ConfirmDialog
          title={`Take ${who} off this time?`}
          description="The time is free again, and they can choose another on the portal. They are emailed that there is news, where your settings allow it."
          submit="Take off"
          onClose={close}
          action={async () => {
            saved('The time is free again.')(
              await call(bookInterview, {
                params: { slotId: asking.slot.id },
                body: { candidateId: null, tell: true },
              }),
            );
          }}
        />
      )}
      {asking?.kind === 'remove' && (
        <ConfirmDialog
          title="Remove this time?"
          description={formatInterview(asking.slot, timeZone)}
          submit="Remove"
          tone="danger"
          onClose={close}
          action={async () => {
            saved('The time is removed.')(
              await call(removeInterview, { params: { slotId: asking.slot.id } }),
            );
          }}
        />
      )}
      {asking?.kind === 'outcome' && (
        <ConfirmDialog
          title={asking.came ? `Did ${who} come?` : `Did ${who} not come?`}
          description={
            asking.came
              ? 'It is kept with their application. The panel can score them now or later.'
              : 'It is recorded, and nothing else happens. You decide whether to offer another time.'
          }
          submit={asking.came ? 'Record that they came' : 'Record that they did not come'}
          onClose={close}
          action={async () => {
            saved('Recorded.')(
              await opened((options) =>
                call(
                  recordInterview,
                  {
                    params: { slotId: asking.slot.id },
                    body: { outcome: asking.came ? 'came' : 'missed' },
                  },
                  options,
                ),
              ),
            );
          }}
        />
      )}
    </div>
  );
}
