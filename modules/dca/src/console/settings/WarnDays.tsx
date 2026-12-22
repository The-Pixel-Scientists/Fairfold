// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, ErrorSummary, Panel, useSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';

import { dcaMessages } from '../../contracts/index.ts';
import { refuse, TextField, wholeOf } from '../fields.tsx';
import { saveSettings } from '../loaders.ts';
import { count } from '../words.ts';
import type { SettingsPartProps } from './shared.ts';

/** How far ahead a milestone, a payment or the end of a contract is said to be coming up. */
export function WarnDays({ settings, canManage, action, onSaved }: SettingsPartProps) {
  const [days, setDays] = useState(String(settings.warnDays));
  const form = useSubmit(['warnDays'], async () => {
    onSaved(
      await saveSettings({
        ...settings,
        warnDays:
          wholeOf('warnDays', days, dcaMessages.warnDays) ??
          refuse('warnDays', dcaMessages.warnDays),
      }),
    );
    action.say('Days saved.');
  });
  return (
    <Panel title="Coming up">
      {canManage ? (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-3">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <TextField
            form={form}
            id="warnDays"
            label="Days ahead to say something is coming up"
            hint="For milestones, payments, and the last day to give notice on a contract."
            numeric
            className="max-w-24"
            value={days}
            onChange={setDays}
          />
          <div>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              Save days
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-body text-ink">
          Milestones, payments and contracts show as coming up {count(settings.warnDays, 'day')}{' '}
          ahead.
        </p>
      )}
    </Panel>
  );
}
