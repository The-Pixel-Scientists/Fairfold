// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Checkbox,
  CheckboxGroup,
  Link,
  Panel,
  SummaryList,
  useSubmit,
  wordChoices,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { arrivalOf } from '../../contracts/index.ts';
import { saveSettings } from '../loaders.ts';
import { SMALL_DONATIONS_PATH } from '../paths.ts';
import { SettingsForm } from './Form.tsx';
import type { SettingsPartProps } from './shared.ts';

const TITLE = 'Small cash donations';

/** Whether to claim on small donations with no declaration, and which ways of giving count. */
export function Small({ settings, canManage, action, onSaved }: SettingsPartProps) {
  const { smallDonations, words } = settings;
  const [on, setOn] = useState(smallDonations.on);
  const [methods, setMethods] = useState(smallDonations.methods);
  const [collections, setCollections] = useState(smallDonations.collections);
  const [filled, setFilled] = useState(settings);
  const form = useSubmit(['smallDonations.methods', 'smallDonations.collections'], async () => {
    const saved = await saveSettings(filled, {
      smallDonations: {
        on,
        methods,
        collections: collections.filter((key) => methods.includes(key)),
      },
    });
    setFilled(saved);
    setOn(saved.smallDonations.on);
    setMethods(saved.smallDonations.methods);
    setCollections(saved.smallDonations.collections);
    onSaved(saved);
    action.say('Small donations saved.');
  });
  // One archived since it was chosen still counts for the gifts there already.
  const offered = words.methods
    .filter(({ key, archived }) => !archived || smallDonations.methods.includes(key))
    .map(({ key, label }) => ({ value: key, label }));
  const waits = words.methods
    .filter((method) => methods.includes(method.key) && arrivalOf(method) !== 'alone')
    .map(({ label }) => label);
  if (!canManage) {
    const named = wordChoices(words.methods)
      .filter(({ value }) => smallDonations.methods.includes(value))
      .map(({ label }) => label);
    return (
      <Panel title={TITLE}>
        <SummaryList
          items={[
            { term: 'Claimed on', value: smallDonations.on ? 'Yes' : 'No' },
            { term: 'Ways of giving that count', value: named.join(', ') || 'None' },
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
          HMRC also tops up cash and contactless donations of £30 or less that have no declaration.{' '}
          <Link to={SMALL_DONATIONS_PATH}>See what you can claim</Link>
        </>
      }
      submit="Save small donations"
      form={form}
    >
      <Checkbox
        id="smallDonations.on"
        label="We claim on small donations"
        checked={on}
        onCheckedChange={setOn}
      />
      {on && (
        <>
          <CheckboxGroup
            id="smallDonations.methods"
            name="smallDonations.methods"
            legend="Ways of giving that count"
            hint={`Only cash and contactless cards do. Cheques, transfers and online payments do not. ${
              waits.length === 0
                ? 'As you have them set up, each counts as soon as it is recorded.'
                : `These count once they are paid in: ${waits.join(', ')}. Any other counts as soon as it is recorded.`
            }`}
            values={methods}
            onValuesChange={setMethods}
            options={offered}
            error={form.errorFor('smallDonations.methods')}
          />
          {methods.length > 0 && (
            <CheckboxGroup
              id="smallDonations.collections"
              name="smallDonations.collections"
              legend="Those that hold many people’s donations"
              hint="Such as a collection tin. One of these can come to more than £30, as long as no single donation in it was. A gift from somebody you name is always one donation."
              values={collections}
              onValuesChange={setCollections}
              options={offered.filter(({ value }) => methods.includes(value))}
              error={form.errorFor('smallDonations.collections')}
            />
          )}
        </>
      )}
    </SettingsForm>
  );
}
