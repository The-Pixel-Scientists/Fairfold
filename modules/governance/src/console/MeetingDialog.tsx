// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import { Button, FormField, Input, Select, Textarea, useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  createMeeting,
  MAX_AGENDA_ITEMS,
  meetingStatuses,
  updateMeeting,
} from '../contracts/index.ts';
import type { Meeting, MeetingStatus } from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { FormDialog } from './Page.tsx';
import { naming } from './problems.ts';
import { statusWords } from './words.ts';

interface Item {
  /** Names the item's boxes while the dialog is open. */
  key: number;
  title: string;
  notes: string;
}

/** `body.agenda.1.title` is the box `agenda-1-title`, and `body.title` is `title`. */
const boxOf = (field: string) => field.replace(/^body\./, '').replaceAll('.', '-');

/** Plans a meeting of a group or, given one, changes its details, agenda and status. */
export function MeetingDialog({
  boardId,
  meeting,
  onClose,
  onSaved,
}: {
  boardId: string;
  meeting?: Meeting;
  onClose: () => void;
  onSaved: (saved: Meeting) => void;
}) {
  const [title, setTitle] = useState(meeting?.title ?? '');
  const [heldOn, setHeldOn] = useState(meeting?.heldOn ?? '');
  const [location, setLocation] = useState(meeting?.location ?? '');
  const [status, setStatus] = useState<MeetingStatus>(meeting?.status ?? 'planned');
  const [items, setItems] = useState<Item[]>(
    (meeting?.agenda ?? []).map((item, key) => ({ key, title: item.title, notes: item.notes })),
  );
  const [nextKey, setNextKey] = useState(items.length);
  const change = (key: number, part: Partial<Item>) => {
    setItems((before) => before.map((item) => (item.key === key ? { ...item, ...part } : item)));
  };

  const opened = useOpened(meeting);
  const form = useSubmit(
    [
      'title',
      'heldOn',
      'location',
      'status',
      ...items.flatMap((_, index) => [
        `agenda-${String(index)}-title`,
        `agenda-${String(index)}-notes`,
      ]),
    ],
    naming(boxOf, async () => {
      const problems: FieldProblem[] = [];
      if (heldOn === '') {
        problems.push({ field: 'heldOn', message: 'Enter the date of the meeting.' });
      }
      refuse(problems);
      const plan = {
        title,
        heldOn,
        location,
        agenda: items.map((item) => ({ title: item.title, notes: item.notes })),
      };
      onSaved(
        meeting === undefined
          ? await call(createMeeting, { body: { boardId, ...plan } })
          : await opened((options) =>
              call(
                updateMeeting,
                {
                  params: { meetingId: meeting.id },
                  body: { ...plan, status, minutes: meeting.minutes },
                },
                options,
              ),
            ),
      );
    }),
  );

  return (
    <FormDialog
      title={meeting === undefined ? 'Plan a meeting' : 'Change this meeting'}
      submit={meeting === undefined ? 'Plan meeting' : 'Save meeting'}
      form={form}
      onClose={onClose}
    >
      <FormField id="title" label="Title" error={form.errorFor('title')}>
        <Input
          value={title}
          onChange={(event) => {
            setTitle(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="heldOn" label="Date" error={form.errorFor('heldOn')}>
          <Input
            type="date"
            value={heldOn}
            onChange={(event) => {
              setHeldOn(event.currentTarget.value);
            }}
          />
        </FormField>
        {meeting !== undefined && (
          <FormField id="status" label="Status" error={form.errorFor('status')}>
            <Select
              value={status}
              onChange={(event) => {
                setStatus(event.currentTarget.value as MeetingStatus);
              }}
            >
              {meetingStatuses.map((value) => (
                <option key={value} value={value}>
                  {statusWords[value]}
                </option>
              ))}
            </Select>
          </FormField>
        )}
      </div>
      <FormField
        id="location"
        label="Where"
        optional
        hint="A room, or that it is online. Leave out home addresses."
        error={form.errorFor('location')}
      >
        <Input
          value={location}
          onChange={(event) => {
            setLocation(event.currentTarget.value);
          }}
        />
      </FormField>
      <fieldset className="flex flex-col gap-3">
        <legend className="text-body font-semibold text-ink">Agenda</legend>
        {items.map((item, index) => (
          <div key={item.key} className="flex flex-col gap-3 rounded-lg border border-divider p-3">
            <FormField
              id={`agenda-${String(index)}-title`}
              label={`Item ${String(index + 1)}`}
              error={form.errorFor(`agenda-${String(index)}-title`)}
            >
              <Input
                value={item.title}
                onChange={(event) => {
                  change(item.key, { title: event.currentTarget.value });
                }}
              />
            </FormField>
            <FormField
              id={`agenda-${String(index)}-notes`}
              label={`Notes for item ${String(index + 1)}`}
              optional
              error={form.errorFor(`agenda-${String(index)}-notes`)}
            >
              <Textarea
                rows={2}
                value={item.notes}
                onChange={(event) => {
                  change(item.key, { notes: event.currentTarget.value });
                }}
              />
            </FormField>
            <div>
              <Button
                variant="quiet"
                onClick={() => {
                  setItems((before) => before.filter((other) => other.key !== item.key));
                }}
              >
                Remove <span className="sr-only">item {String(index + 1)}</span>
              </Button>
            </div>
          </div>
        ))}
        {items.length < MAX_AGENDA_ITEMS && (
          <div>
            <Button
              onClick={() => {
                setItems((before) => [...before, { key: nextKey, title: '', notes: '' }]);
                setNextKey(nextKey + 1);
              }}
            >
              Add an agenda item
            </Button>
          </div>
        )}
      </fieldset>
    </FormDialog>
  );
}
