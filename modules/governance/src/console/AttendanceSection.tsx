// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who was at a meeting (#188): everyone who held a seat on its date, each
// present, sent apologies or absent, with the count against the group's
// quorum. Members who run meetings record it until the minutes are approved.

import { call } from '@pixel-scientists/domain/api';
import { asProblem, Button, DataTable, Notice, Select, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { attendanceStatuses, attendanceWords, setMeetingAttendance } from '../contracts/index.ts';
import type { AttendanceStatus, MeetingAttendance } from '../contracts/index.ts';
import { Section } from './Page.tsx';
import { personWords } from './words.ts';

type Person = MeetingAttendance['people'][number];

const tones = { present: 'success', apologies: 'info', absent: 'warning' } as const;

/** "5 present of 7, quorum of 4 met". */
export function attendanceSummary(people: readonly Person[], quorum: number | null): string {
  const present = people.filter((person) => person.status === 'present').length;
  const apologies = people.filter((person) => person.status === 'apologies').length;
  const seated = people.filter((person) => person.role !== null).length;
  const parts = [`${String(present)} present of ${String(seated)}`];
  if (apologies > 0) parts.push(`${String(apologies)} sent apologies`);
  if (quorum !== null)
    parts.push(`quorum of ${String(quorum)} ${present >= quorum ? 'met' : 'not met'}`);
  return parts.join(', ');
}

export function AttendanceSection({
  meetingId,
  initial,
  quorum,
  canChange,
}: {
  meetingId: string;
  initial: MeetingAttendance;
  quorum: number | null;
  /** Whether the member runs meetings and the minutes are not yet approved. */
  canChange: boolean;
}) {
  const opened = useOpened(initial);
  const [people, setPeople] = useState(initial.people);
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const recorded = people.some((person) => person.status !== null);

  const choose = (personId: string, value: string) => {
    setStatus('');
    setPeople((current) =>
      current.map((person) =>
        person.personId === personId
          ? { ...person, status: value === '' ? null : (value as AttendanceStatus) }
          : person,
      ),
    );
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setProblem('');
    try {
      const saved = await opened((options) =>
        call(
          setMeetingAttendance,
          {
            params: { meetingId },
            body: {
              attendance: people.flatMap((person) =>
                person.status === null
                  ? []
                  : [{ personId: person.personId, status: person.status }],
              ),
            },
          },
          options,
        ),
      );
      setPeople(saved.people);
      setStatus('Attendance saved.');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Attendance was not saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const columns: readonly Column<Person>[] = [
    {
      key: 'person',
      header: 'Name',
      rowHeader: true,
      cell: (row) => personWords(row.personName),
    },
    { key: 'role', header: 'Role', cell: (row) => row.role ?? 'Not a member on this date' },
    {
      key: 'status',
      header: 'Attendance',
      cell: (row) =>
        canChange ? (
          <Select
            className="max-w-56"
            aria-label={`Attendance of ${personWords(row.personName)}`}
            value={row.status ?? ''}
            onChange={(event) => {
              choose(row.personId, event.currentTarget.value);
            }}
          >
            <option value="">Not recorded</option>
            {attendanceStatuses.map((value) => (
              <option key={value} value={value}>
                {attendanceWords[value]}
              </option>
            ))}
          </Select>
        ) : row.status === null ? (
          <span className="text-muted">Not recorded</span>
        ) : (
          <Tag tone={tones[row.status]}>{attendanceWords[row.status]}</Tag>
        ),
    },
  ];

  return (
    <Section
      title="Attendance"
      action={
        canChange &&
        people.length > 0 && (
          <Button aria-disabled={saving || undefined} onClick={() => void save()}>
            Save attendance
          </Button>
        )
      }
    >
      <div role="status" className="empty:hidden">
        {status !== '' && <Notice tone="success" title={status} />}
      </div>
      {problem !== '' && (
        <div role="alert">
          <Notice tone="danger" title={problem} />
        </div>
      )}
      {people.length === 0 ? (
        <p className="text-body text-muted">
          Nobody held a seat on this group on the meeting&rsquo;s date. Add members to the group to
          record who came.
        </p>
      ) : (
        <>
          <p className="text-body text-ink">
            {recorded ? attendanceSummary(people, quorum) : 'Nobody is recorded yet.'}
          </p>
          <DataTable
            caption="Who was at this meeting"
            captionHidden
            columns={columns}
            rows={people}
            rowKey={(row) => row.personId}
          />
        </>
      )}
    </Section>
  );
}
