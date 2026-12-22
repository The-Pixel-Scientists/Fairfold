// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, ErrorSummary, Panel, SummaryList, useSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';

import { ChoiceField, wordChoices } from '../fields.tsx';
import { saveSettings } from '../loaders.ts';
import type { SettingsPartProps } from './shared.ts';

/** Which charitable activity the grants of each programme are reported under. */
export function Programmes({
  settings,
  canManage,
  action,
  onSaved,
  programmes,
}: SettingsPartProps & { programmes: readonly { id: string; title: string }[] }) {
  const { activities } = settings.words;
  const [placed, setPlaced] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      settings.programmeActivities.map((row) => [row.programmeId, row.activityKey]),
    ),
  );
  const form = useSubmit([], async () => {
    onSaved(
      await saveSettings({
        ...settings,
        programmeActivities: programmes.flatMap(({ id }) => {
          const activityKey = placed[id] ?? '';
          return activityKey === '' ? [] : [{ programmeId: id, activityKey }];
        }),
      }),
    );
    action.say('Grant programmes saved.');
  });
  return (
    <Panel title="Grant programmes">
      <p className="text-body text-muted">
        Say which charitable activity each programme's grants belong to, and the report shows them
        beside the work you do yourselves.
      </p>
      {canManage ? (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <div className="grid gap-4 md:grid-cols-2">
            {programmes.map(({ id, title }) => {
              const current = activities.find((each) => each.key === placed[id]);
              return (
                <ChoiceField
                  key={id}
                  form={form}
                  id={`programme-${id}`}
                  label={title}
                  value={placed[id] ?? ''}
                  onChange={(value) => {
                    setPlaced((now) => ({ ...now, [id]: value }));
                  }}
                  options={wordChoices(activities, current)}
                  none="Not chosen yet"
                />
              );
            })}
          </div>
          <div>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              Save programmes
            </Button>
          </div>
        </form>
      ) : (
        <SummaryList
          items={programmes.map(({ id, title }) => ({
            term: title,
            value: activities.find((each) => each.key === placed[id])?.label ?? 'Not chosen yet',
          }))}
        />
      )}
    </Panel>
  );
}
