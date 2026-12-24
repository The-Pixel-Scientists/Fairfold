// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One meeting as a trustee sees it: its agenda, its pack to download, and
// its minutes once they are agreed. Draft minutes stay with the secretary.

import { apiBasePath } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import { downloadTrusteePack, getTrusteeMeeting } from '@pixel-scientists/governance/contracts';
import type { TrusteeMeeting } from '@pixel-scientists/governance/contracts';
import { AddToCalendar, buttonLook, useParams, useTenantTimeZone } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { boardCrumb, BoardScreen, dayOf, DecisionCard, MeetingTags } from './parts.tsx';
import { BOARD_MEETINGS_PATH, boardMeetingPath } from './paths.ts';

const packHref = (meetingId: string) =>
  `${apiBasePath}${downloadTrusteePack.path.replace(':meetingId', encodeURIComponent(meetingId))}`;

function Meeting({ meeting }: { meeting: TrusteeMeeting }) {
  const today = todayIn(useTenantTimeZone());
  return (
    <>
      <div className="flex flex-col gap-3">
        <p className="flex flex-wrap items-center gap-2 text-body text-muted">
          <span>{meeting.board.name}</span>
          <MeetingTags meeting={meeting} />
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <a href={packHref(meeting.id)} download {...buttonLook('primary', 'w-full sm:w-auto')}>
            Download the pack (PDF)
          </a>
          {meeting.status === 'planned' && meeting.heldOn >= today && (
            <AddToCalendar
              entries={[
                {
                  id: `meeting-${meeting.id}`,
                  title: `${meeting.board.name}: ${meeting.title}`,
                  when: { startsOn: meeting.heldOn },
                  place: meeting.location,
                  to: boardMeetingPath(meeting.id),
                },
              ]}
              className="w-full sm:w-auto"
            />
          )}
        </div>
      </div>
      <Block title="Agenda">
        {meeting.agenda.length === 0 ? (
          <p className="text-body text-ink">There is no agenda yet.</p>
        ) : (
          <ol className="flex list-decimal flex-col gap-3 pl-6 text-body text-ink">
            {meeting.agenda.map((item, index) => (
              <li key={index}>
                <span className="font-medium">{item.title}</span>
                {item.notes !== '' && (
                  <span className="block whitespace-pre-line text-muted">{item.notes}</span>
                )}
              </li>
            ))}
          </ol>
        )}
      </Block>
      {meeting.recorded.length > 0 && (
        <Block title="What was decided">
          <ul role="list" className="flex flex-col gap-4">
            {meeting.recorded.map((decision) => (
              <DecisionCard key={decision.id} decision={decision} linked={false} />
            ))}
          </ul>
        </Block>
      )}
      {meeting.status === 'held' && (
        <Block title="Minutes">
          <p className="max-w-prose whitespace-pre-line text-body text-ink">
            {meeting.minutes ?? 'The minutes appear here once they are agreed.'}
          </p>
        </Block>
      )}
    </>
  );
}

function LoadedMeeting({ meetingId }: { meetingId: string }) {
  const read = useCallback(
    () => callApi(getTrusteeMeeting, { params: { meetingId } }),
    [meetingId],
  );
  const { read: state, retry } = useRead(read);
  const meeting = state.status === 'ready' ? state.data : null;
  return (
    <ReadPage
      title={meeting?.title ?? 'Meeting'}
      breadcrumbs={[
        boardCrumb,
        { label: 'Meetings', to: BOARD_MEETINGS_PATH },
        { label: meeting?.title ?? 'Meeting' },
      ]}
      intro={
        meeting !== null && (
          <p>
            {dayOf(meeting.heldOn)}
            {meeting.location !== '' && `, ${meeting.location}`}
          </p>
        )
      }
      read={state}
      retry={retry}
      missing={{
        text: 'We cannot find this meeting among the ones your groups hold.',
        to: BOARD_MEETINGS_PATH,
        link: 'See your meetings',
      }}
    >
      {(loaded) => <Meeting meeting={loaded} />}
    </ReadPage>
  );
}

export default function BoardMeetingPage() {
  const meetingId = useParams()['meetingId'] ?? '';
  return (
    <BoardScreen name={meetingId}>
      <LoadedMeeting meetingId={meetingId} />
    </BoardScreen>
  );
}
