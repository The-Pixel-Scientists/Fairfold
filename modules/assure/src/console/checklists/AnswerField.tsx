// SPDX-License-Identifier: AGPL-3.0-or-later

import { DateInput, FormField, Input, RadioGroup, useTenantDay } from '@pixel-scientists/ui';

import { asksWhenItRunsOut, yesNoValues, type ChecklistVersion } from '../../contracts/index.ts';
import { formatDay, yesNoWords } from '../words.ts';

const TEXT_LIMIT = 500;

/** One question answered with a choice, a date or a line of text. A file question has its own field. */
export function AnswerField({
  item,
  field,
  value,
  error,
  onChange,
}: {
  item: ChecklistVersion['items'][number];
  /** The field's id, which the server's errors name. */
  field: string;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  const tenantDay = useTenantDay();
  const hint = item.help === '' ? undefined : item.help;
  const label = item.required ? item.label : `${item.label} (optional)`;
  if (item.kind === 'yes_no') {
    return (
      <RadioGroup
        legend={label}
        hint={hint}
        id={field}
        name={field}
        value={value}
        onValueChange={onChange}
        options={yesNoValues.map((known) => ({ value: known, label: yesNoWords[known] }))}
        error={error}
      />
    );
  }
  if (item.kind === 'date') {
    const ranOut =
      asksWhenItRunsOut(item) && value !== '' && value < tenantDay(new Date().toISOString());
    return (
      <DateInput
        legend={label}
        hint={
          ranOut ? [hint, `This ran out on ${formatDay(value)}.`].filter(Boolean).join(' ') : hint
        }
        id={field}
        value={value}
        onChange={(next) => {
          onChange(next ?? '');
        }}
        error={error}
      />
    );
  }
  return (
    <FormField
      label={label}
      id={field}
      hint={[hint, `${String(value.length)} of ${String(TEXT_LIMIT)} characters.`]
        .filter(Boolean)
        .join(' ')}
      error={error}
    >
      <Input
        value={value}
        maxLength={TEXT_LIMIT}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </FormField>
  );
}
