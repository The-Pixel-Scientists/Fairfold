// SPDX-License-Identifier: AGPL-3.0-or-later

import { DateInput, FormField, Input } from '@pixel-scientists/ui';

import type { Moment } from './roundDraft.ts';

interface MomentFieldsProps {
  /** Such as `opensAt`: the id of the date, and the start of the time's id. */
  id: string;
  /** Which moment it is, before "date" and "time": "Opening". */
  word: string;
  value: Moment;
  onChange: (value: Moment) => void;
  dateError: string | undefined;
  timeError: string | undefined;
  /** Says which time zone the time is in. */
  zone: string;
}

/** A date and a time, side by side with their controls level. */
export function MomentFields({
  id,
  word,
  value,
  onChange,
  dateError,
  timeError,
  zone,
}: MomentFieldsProps) {
  return (
    <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
      <DateInput
        id={id}
        legend={`${word} date`}
        value={value.date}
        error={dateError}
        onChange={(date) => {
          onChange({ ...value, date });
        }}
      />
      <FormField id={`${id}Time`} label={`${word} time`} hint={zone} error={timeError}>
        <Input
          type="time"
          value={value.time}
          className="w-40"
          onChange={(event) => {
            onChange({ ...value, time: event.currentTarget.value });
          }}
        />
      </FormField>
    </div>
  );
}
