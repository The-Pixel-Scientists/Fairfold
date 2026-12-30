// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Checkbox,
  ChoiceField,
  Link,
  LongText,
  Panel,
  SummaryList,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { isReceipt, shippedReceipt } from '../../contracts/index.ts';
import { saveSettings } from '../loaders.ts';
import { SERVICES_PATH } from '../paths.ts';
import { SettingsForm } from './Form.tsx';
import type { SettingsPartProps } from './shared.ts';

const TITLE = 'Receipts';

/** What a donor is emailed when a payment is recorded as their gift. */
export function Receipts({ settings, canManage, action, onSaved }: SettingsPartProps) {
  const { receipts, letters } = settings;
  const [templateKey, setTemplateKey] = useState(receipts.templateKey ?? '');
  const [thanks, setThanks] = useState(receipts.thanks);
  const [filled, setFilled] = useState(settings);
  const form = useSubmit(['receipts.templateKey'], async () => {
    const saved = await saveSettings(filled, {
      receipts: { templateKey: templateKey === '' ? null : templateKey, thanks },
    });
    setFilled(saved);
    setTemplateKey(saved.receipts.templateKey ?? '');
    setThanks(saved.receipts.thanks);
    onSaved(saved);
    action.say('Receipts saved.');
  });
  const usable = letters.filter(isReceipt);
  const letter = usable.find(({ key }) => key === templateKey) ?? shippedReceipt;
  if (!canManage) {
    return (
      <Panel title={TITLE}>
        <SummaryList
          items={[
            { term: 'Letter', value: letter.name },
            {
              term: 'Counts as the thank-you',
              value: thanks ? 'Yes' : 'No, a thank-you is still to be written',
            },
          ]}
        />
      </Panel>
    );
  }
  return (
    <SettingsForm
      title={TITLE}
      about={
        <>
          A donor is emailed one when their payment is recorded as a gift. Switch it on for each{' '}
          <Link to={SERVICES_PATH}>payment service</Link>, or as you take in a file. Donors with no
          email address get none.
        </>
      }
      submit="Save receipts"
      form={form}
    >
      <ChoiceField
        form={form}
        id="receipts.templateKey"
        label="Letter to send"
        hint="To use one of your own letters, put {{gifts}} and {{organisation}} in it."
        value={templateKey}
        onChange={setTemplateKey}
        options={usable.map(({ key, name }) => ({ value: key, label: name }))}
        none="Fairfold’s receipt"
      />
      <div className="flex flex-col gap-1 text-body text-ink">
        <p className="font-semibold">{letter.subject}</p>
        <LongText label="the receipt">{letter.body}</LongText>
      </div>
      <div className="flex flex-col gap-2">
        <Checkbox
          id="receipts.thanks"
          label="The receipt is the thank-you too"
          checked={thanks}
          onCheckedChange={setThanks}
        />
        <p className="max-w-prose text-sm text-muted">
          Then a gift with a receipt is not on the list to thank.
        </p>
      </div>
    </SettingsForm>
  );
}
