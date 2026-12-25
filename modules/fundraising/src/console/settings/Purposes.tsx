// SPDX-License-Identifier: AGPL-3.0-or-later

import { CheckboxGroup, Panel, useSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { FundraisingChoices } from '../../contracts/index.ts';
import { saveSettings } from '../loaders.ts';
import { SettingsForm } from './Form.tsx';
import type { SettingsPartProps } from './shared.ts';

const TITLE = 'Asking for money';

/** Which of the shared consent purposes cover asking someone for money. */
export function Purposes({
  settings,
  canManage,
  action,
  onSaved,
  purposes,
}: SettingsPartProps & { purposes: FundraisingChoices['purposes'] }) {
  const [chosen, setChosen] = useState<string[]>(settings.contactPurposes);
  const [filled, setFilled] = useState(settings);
  const form = useSubmit(['contactPurposes'], async () => {
    const saved = await saveSettings(filled, { contactPurposes: chosen });
    setFilled(saved);
    setChosen(saved.contactPurposes);
    onSaved(saved);
    action.say('Contact purposes saved.');
  });
  const names = purposes.filter(({ key }) => settings.contactPurposes.includes(key));
  if (!canManage || purposes.length === 0) {
    return (
      <Panel title={TITLE}>
        <p className="text-body text-ink">
          {purposes.length === 0
            ? 'Your organisation has no contact purposes yet. An administrator adds them in the organisation’s settings.'
            : names.length === 0
              ? 'Nobody has said which contact purposes cover asking for money.'
              : `Covered by: ${names.map(({ label }) => label).join(', ')}.`}
        </p>
      </Panel>
    );
  }
  return (
    <SettingsForm
      title={TITLE}
      about="A supporter’s page shows whether they agreed to these. The purposes, and what each person agreed to, are shared by every tool."
      submit="Save purposes"
      form={form}
    >
      <CheckboxGroup
        id="contactPurposes"
        name="contactPurposes"
        legend="Contact purposes that cover asking for money"
        values={chosen}
        onValuesChange={setChosen}
        options={purposes.map(({ key, label }) => ({ value: key, label }))}
        error={form.errorFor('contactPurposes')}
      />
    </SettingsForm>
  );
}
