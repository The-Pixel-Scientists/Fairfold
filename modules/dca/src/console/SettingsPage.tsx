// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useAction, useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { useState } from 'react';

import { loadFormChoices } from './loaders.ts';
import type { FormChoices } from './loaders.ts';
import { ActivitySections, ActivitiesScreen } from './parts.tsx';
import { ACTIVITIES_PATH } from './paths.ts';
import { Programmes } from './settings/Programmes.tsx';
import { Rules } from './settings/Rules.tsx';
import { WarnDays } from './settings/WarnDays.tsx';
import { WordLists } from './settings/WordLists.tsx';

const TITLE = 'Activities settings';

function Settings({ loaded }: { loaded: FormChoices }) {
  const [settings, setSettings] = useState(loaded.settings);
  const action = useAction();
  const part = {
    settings,
    canManage: useCan('dca.settings.manage'),
    action,
    onSaved: setSettings,
  };
  return (
    <>
      {action.said}
      <WordLists {...part} />
      <Rules {...part} currency={loaded.choices.currencies[0] ?? 'GBP'} />
      {loaded.choices.programmes.length > 0 && (
        <Programmes {...part} programmes={loaded.choices.programmes} />
      )}
      <WarnDays {...part} />
    </>
  );
}

/** The organisation's own words, its buying rules, and where its programmes are reported. */
export default function SettingsPage() {
  const { state, retry } = useLoad(loadFormChoices);
  return (
    <ActivitiesScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[{ label: 'Activities', to: ACTIVITIES_PATH }, { label: TITLE }]}
      >
        <ActivitySections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading settings" retry={retry}>
        {(loaded) => <Settings loaded={loaded} />}
      </WhenLoaded>
    </ActivitiesScreen>
  );
}
