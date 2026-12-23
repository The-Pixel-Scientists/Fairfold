// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useAction, useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { useState } from 'react';

import { loadFormChoices } from './loaders.ts';
import type { FormChoices } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import { FUNDRAISING_PATH } from './paths.ts';
import { Days } from './settings/Days.tsx';
import { GiftAidWords } from './settings/GiftAidWords.tsx';
import { Letters } from './settings/Letters.tsx';
import { Purposes } from './settings/Purposes.tsx';
import { WordLists } from './settings/WordLists.tsx';

const TITLE = 'Fundraising settings';

function Settings({ loaded }: { loaded: FormChoices }) {
  const [settings, setSettings] = useState(loaded.settings);
  const action = useAction();
  const part = {
    settings,
    canManage: useCan('fundraising.settings.manage'),
    action,
    onSaved: setSettings,
  };
  return (
    <>
      {action.said}
      <GiftAidWords {...part} />
      <Letters {...part} />
      <Purposes {...part} purposes={loaded.choices.purposes} />
      <WordLists {...part} />
      <Days {...part} />
    </>
  );
}

/** The organisation's own words, letters, Gift Aid details and reminders. */
export default function SettingsPage() {
  const { state, retry } = useLoad(loadFormChoices);
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading settings" retry={retry}>
        {(loaded) => <Settings loaded={loaded} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
