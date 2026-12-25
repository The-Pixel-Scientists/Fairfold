// SPDX-License-Identifier: AGPL-3.0-or-later

import { Panel, refuse, SummaryList, TextField, useSubmit, wholeOf } from '@pixel-scientists/ui';
import { useState } from 'react';

import { fundraisingMessages } from '../../contracts/index.ts';
import type { FundraisingSettings } from '../../contracts/index.ts';
import { saveSettings } from '../loaders.ts';
import { count } from '../words.ts';
import { SettingsForm } from './Form.tsx';
import type { SettingsPartProps } from './shared.ts';

type Day = 'thankDays' | 'warnDays' | 'lateDays' | 'lapseMonths';

const TITLE = 'Reminders';

const parts: readonly { key: Day; label: string; hint: string; unit: string; wrong: string }[] = [
  {
    key: 'thankDays',
    label: 'Days before a thank-you is late',
    hint: 'Counted from the day the gift came in.',
    unit: 'day',
    wrong: fundraisingMessages.days,
  },
  {
    key: 'warnDays',
    label: 'Days ahead to say something is coming up',
    hint: 'For decisions, next steps, pledges, legacies and the end of a campaign.',
    unit: 'day',
    wrong: fundraisingMessages.days,
  },
  {
    key: 'lateDays',
    label: 'Days before a promised payment counts as missed',
    hint: 'Counted from the day it was due, to give the bank time.',
    unit: 'day',
    wrong: fundraisingMessages.lateDays,
  },
  {
    key: 'lapseMonths',
    label: 'Months without a gift before a supporter has lapsed',
    hint: 'So you can find people to win back.',
    unit: 'month',
    wrong: fundraisingMessages.lapseMonths,
  },
];

const typedFrom = (settings: Pick<FundraisingSettings, Day>): Readonly<Record<Day, string>> => ({
  thankDays: String(settings.thankDays),
  warnDays: String(settings.warnDays),
  lateDays: String(settings.lateDays),
  lapseMonths: String(settings.lapseMonths),
});

/** How long to wait before the tool says something. */
export function Days({ settings, canManage, action, onSaved }: SettingsPartProps) {
  const [filled, setFilled] = useState(settings);
  const [typed, setTyped] = useState(() => typedFrom(settings));
  const form = useSubmit(
    parts.map(({ key }) => key),
    async () => {
      const read = Object.fromEntries(
        parts.map(({ key, wrong }) => [key, wholeOf(key, typed[key], wrong) ?? refuse(key, wrong)]),
      ) as Pick<FundraisingSettings, Day>;
      const saved = await saveSettings(filled, read);
      setFilled(saved);
      setTyped(typedFrom(saved));
      onSaved(saved);
      action.say('Reminders saved.');
    },
  );
  if (!canManage) {
    return (
      <Panel title={TITLE}>
        <SummaryList
          items={parts.map(({ key, label, unit }) => ({
            term: label,
            value: count(settings[key], unit),
          }))}
        />
      </Panel>
    );
  }
  return (
    <SettingsForm title={TITLE} submit="Save reminders" form={form}>
      {parts.map(({ key, label, hint }) => (
        <TextField
          key={key}
          form={form}
          id={key}
          label={label}
          hint={hint}
          numeric
          className="max-w-24"
          value={typed[key]}
          onChange={(value) => {
            setTyped((now) => ({ ...now, [key]: value }));
          }}
        />
      ))}
    </SettingsForm>
  );
}
