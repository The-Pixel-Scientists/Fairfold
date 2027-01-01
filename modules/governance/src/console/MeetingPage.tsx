// SPDX-License-Identifier: AGPL-3.0-or-later

import { apiBasePath, call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  AddToCalendar,
  Button,
  buttonClassName,
  EmptyState,
  FormField,
  LongText,
  Notice,
  useAnnounce,
  PageHeader,
  RecordTasksPanel,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { hasChanged, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addMeetingTask,
  approveMinutes,
  commentOnMeeting,
  downloadMeetingPack,
  listMeetingTasks,
  meetingEntry,
  updateMeeting,
} from '../contracts/index.ts';
import type { Meeting } from '../contracts/index.ts';
import { AttendanceSection } from './AttendanceSection.tsx';
import { Comments } from './Comments.tsx';
import { DecisionsSection } from './DecisionsSection.tsx';
import { loadMeetingPage } from './loaders.ts';
import type { MeetingPageData } from './loaders.ts';
import { MeetingDialog } from './MeetingDialog.tsx';
import { FormDialog, Gate, RemoveDialog, Section, useParam } from './Page.tsx';
import { boardPath, GOVERNANCE_PATH, meetingPath } from './paths.ts';
import { naming, topField } from './problems.ts';
import { formatDay, statusWords } from './words.ts';

const statusTones = { planned: 'info', held: 'success', cancelled: 'neutral' } as const;

/** Writes or changes the minutes, and marks a planned meeting as held when they are first written. */
function MinutesDialog({
  meeting,
  onClose,
  onSaved,
}: {
  meeting: Meeting;
  onClose: () => void;
  /** Called with what to say: saving minutes for a planned meeting also marks it as held. */
  onSaved: (said: string) => void;
}) {
  const [minutes, setMinutes] = useState(meeting.minutes);
  const opened = useOpened(meeting);
  const form = useSubmit(
    ['minutes'],
    naming(topField, async () => {
      const held = meeting.status === 'planned' && minutes.trim() !== '';
      await opened((options) =>
        call(
          updateMeeting,
          {
            params: { meetingId: meeting.id },
            body: {
              title: meeting.title,
              heldOn: meeting.heldOn,
              location: meeting.location,
              agenda: meeting.agenda.map(({ title, notes }) => ({ title, notes })),
              status: held ? 'held' : meeting.status,
              minutes,
            },
          },
          options,
        ),
      );
      onSaved(held ? 'Minutes saved. The meeting is marked as held.' : 'Minutes saved.');
    }),
  );
  return (
    <FormDialog
      title="Minutes"
      description="Saving minutes for a planned meeting marks it as held."
      submit="Save minutes"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="minutes"
        label="Minutes"
        hint="Record who attended and what was agreed. Leave out personal details that are not needed."
        error={form.errorFor('minutes')}
      >
        <Textarea
          rows={16}
          value={minutes}
          onChange={(event) => {
            setMinutes(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

function MeetingView({ initial }: { initial: MeetingPageData }) {
  const [data, setData] = useState(initial);
  const [open, setOpen] = useState<'edit' | 'minutes' | 'approve' | null>(null);
  const [problem, setProblem] = useState('');
  const { meeting, board, members, decisions } = data;
  const today = todayIn(useTenantTimeZone());
  const approved = meeting.minutesApprovedAt !== null;
  const canRun = useCan('governance.meetings.manage') && board.archivedAt === null && !approved;

  const close = () => {
    setOpen(null);
  };
  const reload = async () => {
    setData(await loadMeetingPage(meeting.id));
    setProblem('');
  };
  // A dialog closes and the page is drawn again, so what it did is said in words.
  const announce = useAnnounce();
  const saved = (said: string) => {
    announce(said);
    close();
    void reload();
  };

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance', to: GOVERNANCE_PATH },
          { label: board.name, to: boardPath(board.id) },
          { label: meeting.title },
        ]}
        title={meeting.title}
        description={
          meeting.location === ''
            ? formatDay(meeting.heldOn)
            : `${formatDay(meeting.heldOn)}, ${meeting.location}`
        }
        eyebrow={<Tag tone={statusTones[meeting.status]}>{statusWords[meeting.status]}</Tag>}
        actions={
          <div className="flex flex-wrap gap-2">
            <a
              href={`${apiBasePath}${downloadMeetingPack.path.replace(':meetingId', meeting.id)}`}
              download
              className={buttonClassName('secondary')}
            >
              Download board pack (PDF)
            </a>
            {canRun && (
              <Button
                onClick={() => {
                  setOpen('edit');
                }}
              >
                Change this meeting
              </Button>
            )}
            {meeting.status === 'planned' && meeting.heldOn >= today && (
              <AddToCalendar
                entries={[meetingEntry({ ...meeting, board }, meetingPath(meeting.id))]}
              />
            )}
          </div>
        }
      />
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
      {approved && (
        <Notice tone="success" title="The minutes are approved">
          Approved on {formatDay(meeting.minutesApprovedAt ?? '')}. The meeting, its agenda and its
          decisions can no longer change.
        </Notice>
      )}
      <Section title="Agenda">
        {meeting.agenda.length === 0 ? (
          <EmptyState title="No agenda yet">
            <p>
              {canRun
                ? 'Change this meeting to add the items it will cover.'
                : 'This meeting has no agenda items.'}
            </p>
          </EmptyState>
        ) : (
          <ol className="flex list-decimal flex-col gap-2 pl-6 text-body text-ink">
            {meeting.agenda.map((item) => (
              <li key={item.id} className="min-w-0 wrap-anywhere">
                <span className="font-semibold">{item.title}</span>
                {item.notes !== '' && (
                  <LongText lines={3} label={`the notes on ${item.title}`} className="text-muted">
                    {item.notes}
                  </LongText>
                )}
              </li>
            ))}
          </ol>
        )}
      </Section>
      {(data.comments.comments.length > 0 || data.comments.open) && (
        <Comments
          comments={data.comments.comments}
          canAnswer={canRun && data.comments.open}
          send={async (text) => {
            const comments = await call(commentOnMeeting, {
              params: { meetingId: meeting.id },
              body: { text },
            });
            setData((current) => ({ ...current, comments }));
          }}
        />
      )}
      <Section
        title="Minutes"
        action={
          canRun && (
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  setOpen('minutes');
                }}
              >
                {meeting.minutes === '' ? 'Write the minutes' : 'Change the minutes'}
              </Button>
              {meeting.status === 'held' && meeting.minutes !== '' && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setOpen('approve');
                  }}
                >
                  Approve the minutes
                </Button>
              )}
            </div>
          )
        }
      >
        {meeting.minutes === '' ? (
          <EmptyState title="No minutes yet">
            <p>
              {canRun
                ? 'Write the minutes after the meeting. Once the group agrees them, approve them here.'
                : 'Minutes appear here once someone who runs meetings writes them.'}
            </p>
          </EmptyState>
        ) : (
          <p className="whitespace-pre-line rounded-lg border border-divider bg-surface p-4 text-body text-ink">
            {meeting.minutes}
          </p>
        )}
      </Section>
      <AttendanceSection
        meetingId={meeting.id}
        initial={data.attendance}
        quorum={board.quorum}
        canChange={canRun && !approved}
      />
      <DecisionsSection
        boardId={board.id}
        decisions={decisions}
        members={members}
        meetings={[]}
        fixedMeeting={{
          id: meeting.id,
          title: meeting.title,
          heldOn: meeting.heldOn,
          closed: approved,
        }}
        canChange={canRun}
        reload={reload}
      />
      <RecordTasksPanel
        routes={{ list: listMeetingTasks, add: addMeetingTask }}
        params={{ meetingId: meeting.id }}
        record="this meeting"
        title="Actions from this meeting"
      />
      {open === 'edit' && (
        <MeetingDialog
          boardId={board.id}
          meeting={meeting}
          onClose={close}
          onSaved={() => {
            saved('Meeting changed.');
          }}
        />
      )}
      {open === 'minutes' && <MinutesDialog meeting={meeting} onClose={close} onSaved={saved} />}
      {open === 'approve' && (
        <RemoveDialog
          title="Approve these minutes?"
          description="Approve them once the group has agreed they are right. After that the meeting, its agenda and its decisions cannot change. You cannot undo this."
          submit="Approve minutes"
          onClose={close}
          action={async () => {
            try {
              await call(
                approveMinutes,
                { params: { meetingId: meeting.id } },
                { openedAt: meeting.updatedAt },
              );
            } catch (error) {
              if (!hasChanged(error)) throw error;
              close();
              await reload();
              setProblem(
                'This meeting has changed since you opened it, so its minutes are not approved. Read what they say now, then approve them.',
              );
              return;
            }
            announce('Minutes approved.');
            close();
            await reload();
          }}
        />
      )}
    </>
  );
}

function LoadedMeeting({ meetingId }: { meetingId: string }) {
  const { state, retry } = useLoad(loadMeetingPage, meetingId);
  return (
    <WhenLoaded state={state} label="Loading the meeting" retry={retry}>
      {(loaded) => <MeetingView key={loaded.meeting.id} initial={loaded} />}
    </WhenLoaded>
  );
}

/** One meeting: its agenda, minutes and the decisions made at it. */
export default function MeetingPage() {
  return (
    <Gate permission="governance.records.read" title="Meeting">
      <LoadedMeeting meetingId={useParam('meetingId')} />
    </Gate>
  );
}
