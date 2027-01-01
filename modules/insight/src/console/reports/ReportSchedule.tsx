// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatClock } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  Checkbox,
  Dialog,
  ErrorSummary,
  FormField,
  RadioGroup,
  Select,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { LAST_MONTH_DAY, scheduleFrequencies, scheduleRecipients } from '../../contracts/index.ts';
import type {
  DashboardTeams,
  ReportSchedule as Schedule,
  ReportScheduleInput,
  ReportScheduleState,
  ScheduleFrequency,
  ScheduleRecipients,
} from '../../contracts/index.ts';
import {
  loadDashboardTeams,
  loadReportSchedule,
  setReportSchedule,
  stopReportSchedule,
} from '../api.ts';
import { formatDate } from '../format.ts';
import { Section } from '../parts.tsx';

const UNEXPECTED = 'Something went wrong. Try again.';
const FIELDS = ['frequency', 'day', 'hour', 'recipients', 'teamId', 'paused'] as const;

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const frequencyLabels: Record<ScheduleFrequency, string> = {
  weekly: 'Every week',
  monthly: 'Every month',
};

const recipientLabels: Record<ScheduleRecipients, string> = {
  me: 'Me',
  team: 'A team I am in',
};

/** "1st", "2nd", "11th", "23rd". */
function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${String(day)}th`;
  return `${String(day)}${['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
}

const clock = (hour: number) => formatClock(hour, 0);

/** "every Monday at 9am" or "on the 1st of each month at 9am". */
export function scheduleWords(schedule: Pick<Schedule, 'frequency' | 'day' | 'hour'>): string {
  const when =
    schedule.frequency === 'weekly'
      ? `every ${WEEKDAYS[schedule.day - 1] ?? 'week'}`
      : `on the ${ordinal(schedule.day)} of each month`;
  return `${when} at ${clock(schedule.hour)}`;
}

/** Where the time zone's name reads better as a place: "Europe/London" is "London time". */
const zoneWords = (zone: string) => `${(zone.split('/').pop() ?? zone).replaceAll('_', ' ')} time`;

interface Draft {
  frequency: ScheduleFrequency;
  day: number;
  hour: number;
  recipients: ScheduleRecipients;
  teamId: string;
  paused: boolean;
}

const draftOf = (schedule: Schedule | null): Draft =>
  schedule === null
    ? { frequency: 'weekly', day: 1, hour: 9, recipients: 'me', teamId: '', paused: false }
    : {
        frequency: schedule.frequency,
        day: schedule.day,
        hour: schedule.hour,
        recipients: schedule.recipients,
        teamId: schedule.teamId ?? '',
        paused: schedule.paused,
      };

function ScheduleForm({
  reportId,
  state,
  teams,
  onSaved,
  onCancel,
}: {
  reportId: string;
  state: ReportScheduleState;
  teams: DashboardTeams['teams'];
  onSaved: (state: ReportScheduleState) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(draftOf(state.schedule));
  const set = (change: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const opened = useOpened(state.schedule);
  const form = useSubmit(FIELDS, async () => {
    const body: ReportScheduleInput = {
      frequency: draft.frequency,
      day: draft.day,
      hour: draft.hour,
      recipients: draft.recipients,
      teamId: draft.recipients === 'team' && draft.teamId !== '' ? draft.teamId : null,
      paused: draft.paused,
    };
    onSaved(await opened((options) => setReportSchedule(reportId, body, options)));
  });
  const days =
    draft.frequency === 'weekly'
      ? WEEKDAYS.map((name, index) => ({ value: index + 1, label: name }))
      : Array.from({ length: LAST_MONTH_DAY }, (_, index) => ({
          value: index + 1,
          label: `The ${ordinal(index + 1)}`,
        }));
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <RadioGroup
        legend="How often"
        name="frequency"
        id="frequency"
        error={form.errorFor('frequency')}
        value={draft.frequency}
        onValueChange={(value) => {
          const frequency = scheduleFrequencies.find((each) => each === value);
          if (frequency !== undefined) set({ frequency, day: 1 });
        }}
        options={scheduleFrequencies.map((value) => ({ value, label: frequencyLabels[value] }))}
      />
      <div className="flex flex-wrap gap-4">
        <FormField
          label={draft.frequency === 'weekly' ? 'Day of the week' : 'Day of the month'}
          id="day"
          hint={
            draft.frequency === 'monthly' ? 'Up to the 28th, which every month has.' : undefined
          }
          error={form.errorFor('day')}
        >
          <Select
            name="day"
            value={String(draft.day)}
            onChange={(event) => {
              set({ day: Number(event.target.value) });
            }}
          >
            {days.map((day) => (
              <option key={day.value} value={day.value}>
                {day.label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label="Time"
          id="hour"
          hint={`In ${zoneWords(state.timezone)}.`}
          error={form.errorFor('hour')}
        >
          <Select
            name="hour"
            value={String(draft.hour)}
            onChange={(event) => {
              set({ hour: Number(event.target.value) });
            }}
          >
            {Array.from({ length: 24 }, (_, hour) => (
              <option key={hour} value={hour}>
                {clock(hour)}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <RadioGroup
        legend="Send it to"
        name="recipients"
        id="recipients"
        hint="A team gets it as the team stands each time it is sent."
        error={form.errorFor('recipients')}
        value={draft.recipients}
        onValueChange={(value) => {
          const recipients = scheduleRecipients.find((each) => each === value);
          if (recipients !== undefined) set({ recipients });
        }}
        options={scheduleRecipients
          .filter((value) => value !== 'team' || teams.length > 0)
          .map((value) => ({ value, label: recipientLabels[value] }))}
      />
      {draft.recipients === 'team' && (
        <FormField label="Team" id="teamId" error={form.errorFor('teamId')}>
          <Select
            name="teamId"
            value={draft.teamId}
            onChange={(event) => {
              set({ teamId: event.target.value });
            }}
          >
            <option value="">Choose a team</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      {state.schedule !== null && (
        <Checkbox
          id="paused"
          label="Pause it for now"
          checked={draft.paused}
          onCheckedChange={(paused) => {
            set({ paused });
          }}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {state.schedule === null ? 'Start emailing' : 'Save changes'}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

const loadPanel = (reportId: string) =>
  Promise.all([loadReportSchedule(reportId), loadDashboardTeams()]);

function Panel({
  reportId,
  initial,
  teams,
}: {
  reportId: string;
  initial: ReportScheduleState;
  teams: DashboardTeams['teams'];
}) {
  const [state, setState] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { schedule } = state;

  async function stop() {
    try {
      await stopReportSchedule(reportId);
      setState({ ...state, schedule: null });
      setStopping(false);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? UNEXPECTED);
    }
  }

  if (editing) {
    return (
      <ScheduleForm
        reportId={reportId}
        state={state}
        teams={teams}
        onSaved={(saved) => {
          setState(saved);
          setEditing(false);
        }}
        onCancel={() => {
          setEditing(false);
        }}
      />
    );
  }
  const to = schedule?.recipients === 'team' ? `the ${schedule.teamName ?? 'chosen'} team` : 'you';
  return (
    <div className="flex flex-col gap-3">
      {schedule === null ? (
        <p className="text-body text-muted">
          Have this report emailed to you, or a team you are in, every week or month. The email
          links to the report; its figures are worked out when someone opens it.
        </p>
      ) : (
        <p className="text-body text-ink">
          {schedule.paused
            ? `Paused. When it starts again it goes to ${to} ${scheduleWords(schedule)}.`
            : `Emailed to ${to} ${scheduleWords(schedule)}, ${zoneWords(state.timezone)}. Next on ${formatDate(schedule.nextSendAt ?? '', state.timezone)}.`}
          {schedule.lastSentAt !== null &&
            ` Last sent ${formatDate(schedule.lastSentAt, state.timezone)}.`}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => {
            setEditing(true);
          }}
        >
          {schedule === null ? 'Email this report' : 'Change the email'}
        </Button>
        {schedule !== null && (
          <Button
            variant="dangerOutline"
            onClick={() => {
              setProblem(null);
              setStopping(true);
            }}
          >
            Stop emailing
          </Button>
        )}
      </div>
      <Dialog
        open={stopping}
        onOpenChange={setStopping}
        title="Stop emailing this report?"
        description="Nobody gets it again unless you set it up again. The report stays."
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setStopping(false);
              }}
            >
              Keep emailing
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                void stop();
              }}
            >
              Stop emailing
            </Button>
          </>
        }
      >
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
      </Dialog>
    </div>
  );
}

/** A member's own email of a warehouse report: set up, changed, paused or stopped. */
export function ReportScheduleSection({ reportId }: { reportId: string }) {
  const { state, retry } = useLoad(loadPanel, reportId);
  return (
    <Section title="Email this report">
      <WhenLoaded state={state} label="Loading the report's email" retry={retry}>
        {([schedule, { teams }]) => <Panel reportId={reportId} initial={schedule} teams={teams} />}
      </WhenLoaded>
    </Section>
  );
}
