// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Shifts to come: the ones the volunteer has a place on, and the ones they
// could take. A shift that overlaps one of theirs says so, and taking it asks
// first. The server decides who gets the last place.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import {
  formatShift,
  giveUpShift,
  listMyShifts,
  takeShift,
} from '@pixel-scientists/volunteers/contracts';
import type { MyShift, MyShiftList } from '@pixel-scientists/volunteers/contracts';
import { AddToCalendar, Button, FormField, Select, Tag } from '@pixel-scientists/ui';
import type { PageCalendarEntry } from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { AskFirst, Card, Said, OwnScreen, useChange } from '../own/parts.tsx';
import { VOLUNTEER_SHIFTS_PATH } from '../paths.ts';
import { VolunteerPage } from './parts.tsx';
import type { Change } from '../own/parts.tsx';

const readShifts = () => callApi(listMyShifts, {});

/** How many shifts to take show at a time. */
const STEP = 20;

const calendarEntry = (shift: MyShift): PageCalendarEntry => ({
  id: `shift-${shift.id}`,
  title: `Volunteering: ${shift.role.title}`,
  when: { startsAt: shift.startsAt, endsAt: shift.endsAt },
  place: shift.place,
  notes: shift.note,
  to: VOLUNTEER_SHIFTS_PATH,
});

function Shift({ shift, change }: { shift: MyShift; change: Change<MyShiftList> }) {
  const when = formatShift(shift, change.data.timeZone);
  const take = (goAhead: boolean) =>
    change.run(
      () => callApi(takeShift, { params: { shiftId: shift.id }, body: { goAhead } }),
      `You have a place on ${when}.`,
    );
  return (
    <Card>
      <div className="flex flex-col items-start gap-1">
        <h3 className="text-body font-semibold text-ink">{when}</h3>
        <p className="text-body text-ink [overflow-wrap:anywhere]">
          {[shift.role.title, shift.place].filter((text) => text !== '').join(', ')}
        </p>
        {shift.note !== '' && (
          <p className="max-w-prose whitespace-pre-line text-body text-muted">{shift.note}</p>
        )}
        {shift.cancelled && <Tag tone="warning">Cancelled</Tag>}
        {shift.clash && !shift.cancelled && (
          <Tag tone="warning">
            {shift.mine ? 'Overlaps another of your shifts' : 'You have another shift then'}
          </Tag>
        )}
        {!shift.mine && (
          <p className="text-body text-muted">
            {shift.placesLeft === 1 ? '1 place left' : `${String(shift.placesLeft)} places left`}
          </p>
        )}
      </div>
      {!shift.mine && !shift.clash && (
        <div>
          <Button
            className="w-full sm:w-auto"
            aria-disabled={change.pending || undefined}
            onClick={() => void take(false)}
          >
            Take a place <span className="sr-only">{`on ${when}`}</span>
          </Button>
        </div>
      )}
      {!shift.mine && shift.clash && (
        <div>
          <AskFirst
            label="Take a place"
            about={`on ${when}`}
            title="Take both shifts?"
            description="This overlaps another shift you have a place on. Check that you can do both."
            confirm="Take a place"
            keep="Leave it"
            tone="primary"
            pending={change.pending}
            action={() => take(true)}
          />
        </div>
      )}
      {shift.mine && !shift.cancelled && (
        <AddToCalendar entries={[calendarEntry(shift)]} about={when} className="w-full sm:w-auto" />
      )}
      {shift.mine && !shift.cancelled && shift.canGiveUp && (
        <div>
          <AskFirst
            label="Give up my place"
            about={`on ${when}`}
            title="Give up your place?"
            description={`Someone else can then take your place on ${when}.`}
            confirm="Give up my place"
            keep="Keep my place"
            pending={change.pending}
            action={() =>
              change.run(
                () => callApi(giveUpShift, { params: { shiftId: shift.id } }),
                `You have given up your place on ${when}.`,
              )
            }
          />
        </div>
      )}
      {shift.mine && !shift.cancelled && !shift.canGiveUp && (
        <p className="max-w-prose text-body text-muted">
          It is too close to this shift to give up your place here. If you cannot come, contact us.
        </p>
      )}
    </Card>
  );
}

function Shifts({ first }: { first: MyShiftList }) {
  const change = useChange(first);
  const [roleId, setRoleId] = useState('');
  const [limit, setLimit] = useState(STEP);
  const { shifts } = change.data;
  const mine = shifts.filter((shift) => shift.mine);
  const going = mine.filter((shift) => !shift.cancelled);
  const open = shifts.filter((shift) => !shift.mine);
  const roles = [...new Map(open.map(({ role }) => [role.id, role])).values()].sort((a, b) =>
    a.title.localeCompare(b.title, LANGUAGE),
  );
  const wanted = open.filter(({ role }) => roleId === '' || role.id === roleId);
  return (
    <>
      <Said said={change.said} />
      <Block title="Your shifts">
        {mine.length === 0 ? (
          <p className="text-body text-ink">You have no shifts to come.</p>
        ) : (
          <ul role="list" className="flex flex-col gap-4">
            {mine.map((shift) => (
              <Shift key={shift.id} shift={shift} change={change} />
            ))}
          </ul>
        )}
        {going.length > 1 && (
          <AddToCalendar
            label="Add all your shifts to your calendar"
            entries={going.map(calendarEntry)}
            className="w-full sm:w-auto"
          />
        )}
      </Block>
      <Block title="Shifts you could take">
        {roles.length > 1 && (
          <FormField id="shift-role" label="Role">
            <Select
              value={roleId}
              onChange={(event) => {
                setRoleId(event.currentTarget.value);
                setLimit(STEP);
              }}
            >
              <option value="">All your roles</option>
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.title}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        {wanted.length === 0 ? (
          <p className="max-w-prose text-body text-ink">
            There are no shifts to take at the moment. Shifts show here once you are active in a
            role and there are places to fill.
          </p>
        ) : (
          <ul role="list" className="flex flex-col gap-4">
            {wanted.slice(0, limit).map((shift) => (
              <Shift key={shift.id} shift={shift} change={change} />
            ))}
          </ul>
        )}
        {wanted.length > limit && (
          <div className="flex flex-col items-start gap-3">
            <p role="status" className="text-body text-muted">
              {`Showing ${String(limit)} of ${String(wanted.length)}`}
            </p>
            <Button
              className="w-full sm:w-auto"
              onClick={() => {
                setLimit(limit + STEP);
              }}
            >
              Show more shifts
            </Button>
          </div>
        )}
      </Block>
    </>
  );
}

function MyShifts() {
  const { read, retry } = useRead(readShifts);
  return (
    <VolunteerPage title="Shifts" read={read} retry={retry}>
      {(list) => <Shifts first={list} />}
    </VolunteerPage>
  );
}

export default function ShiftsPage() {
  return (
    <OwnScreen>
      <MyShifts />
    </OwnScreen>
  );
}
