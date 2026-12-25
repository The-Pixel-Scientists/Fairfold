// SPDX-License-Identifier: AGPL-3.0-or-later

import { LongText, Panel, SummaryList, TextField, useSubmit } from '@pixel-scientists/ui';
import { useState } from 'react';

import { giftAidWording } from '../../contracts/index.ts';
import { saveSettings } from '../loaders.ts';
import { SettingsForm } from './Form.tsx';
import type { SettingsPartProps } from './shared.ts';

const TITLE = 'Gift Aid';

/** The charity as HMRC knows it, and what a donor agrees to. */
export function GiftAidWords({ settings, canManage, action, onSaved }: SettingsPartProps) {
  const { giftAid } = settings;
  const [charityName, setCharityName] = useState(giftAid.charityName);
  const [wordingAll, setWordingAll] = useState(giftAid.wordingAll);
  const [wordingOne, setWordingOne] = useState(giftAid.wordingOne);
  const [filled, setFilled] = useState(settings);
  const form = useSubmit(
    ['giftAid.charityName', 'giftAid.wordingAll', 'giftAid.wordingOne'],
    async () => {
      const typed = { charityName, wordingAll, wordingOne };
      const saved = await saveSettings(filled, { giftAid: typed });
      setFilled(saved);
      setCharityName(saved.giftAid.charityName);
      setWordingAll(saved.giftAid.wordingAll);
      setWordingOne(saved.giftAid.wordingOne);
      onSaved(saved);
      action.say('Gift Aid details saved.');
    },
  );
  if (!canManage) {
    return (
      <Panel title={TITLE}>
        <SummaryList
          items={[
            { term: 'Charity', value: giftAid.charityName || 'Not entered yet' },
            {
              term: 'What a donor agrees to',
              value: (
                <LongText label="what a donor agrees to">
                  {giftAidWording(giftAid.wordingAll, giftAid.charityName || 'your charity')}
                </LongText>
              ),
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
          The wording is HMRC’s own. If you change it, keep what{' '}
          <a href="https://www.gov.uk/guidance/gift-aid-declarations-claiming-tax-back-on-donations">
            a declaration has to say
          </a>
          , or HMRC can refuse the claim. Declarations already recorded keep the words they were
          given with.
        </>
      }
      submit="Save Gift Aid details"
      form={form}
    >
      <TextField
        form={form}
        id="giftAid.charityName"
        label="Charity name, as HMRC knows it"
        hint="It takes the place of {{charity}} in the wording."
        value={charityName}
        onChange={setCharityName}
      />
      <TextField
        form={form}
        id="giftAid.wordingAll"
        label="What a donor agrees to, for every gift"
        rows={7}
        value={wordingAll}
        onChange={setWordingAll}
      />
      <TextField
        form={form}
        id="giftAid.wordingOne"
        label="What a donor agrees to, for one gift"
        rows={7}
        value={wordingOne}
        onChange={setWordingOne}
      />
    </SettingsForm>
  );
}
