// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Link,
  LinkButton,
  Notice,
  PageHeader,
  useAction,
  useCan,
  useLoad,
  useLocation,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { loadFormChoices } from './loaders.ts';
import type { FormChoices } from './loaders.ts';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import { declarationWaiting, FUNDRAISING_PATH, SERVICES_PATH } from './paths.ts';
import { Days } from './settings/Days.tsx';
import { GiftAidWords } from './settings/GiftAidWords.tsx';
import { Letters } from './settings/Letters.tsx';
import { Purposes } from './settings/Purposes.tsx';
import { Receipts } from './settings/Receipts.tsx';
import { Small } from './settings/Small.tsx';
import { WordLists } from './settings/WordLists.tsx';

const TITLE = 'Fundraising settings';

function Settings({ loaded }: { loaded: FormChoices }) {
  const [settings, setSettings] = useState(loaded.settings);
  const action = useAction();
  const waiting = declarationWaiting(useLocation().search);
  const part = {
    settings,
    canManage: useCan('fundraising.settings.manage'),
    action,
    onSaved: setSettings,
  };
  return (
    <>
      {action.said}
      {waiting !== null &&
        (settings.giftAid.charityName === '' ? (
          <Notice tone="info" title="A declaration is waiting for this">
            Enter the charity’s name as HMRC knows it, under Gift Aid, and save it.
          </Notice>
        ) : (
          <Notice tone="success" title="You can record the declaration now">
            <Link to={waiting}>Go back to the declaration</Link>
          </Notice>
        ))}
      <GiftAidWords {...part} />
      <Small {...part} />
      <Letters {...part} />
      <Receipts {...part} />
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
        actions={<LinkButton to={SERVICES_PATH}>Payment services</LinkButton>}
      >
        <FundraisingSections />
      </PageHeader>
      <WhenLoaded state={state} label="Loading settings" retry={retry}>
        {(loaded) => <Settings loaded={loaded} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
