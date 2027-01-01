// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  CheckboxGroup,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  PageHeader,
  Panel,
  SaidNotice,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { getFieldSettings, setFieldSettings } from '../contracts/index.ts';
import type { FieldSettings, PhoneRules } from '../contracts/index.ts';
import { FieldSections, Gate } from './Page.tsx';
import { FIELD_PATH } from './paths.ts';

const loadSettings = () => call(getFieldSettings, {});

const numbers = [
  {
    name: 'holdDays',
    label: 'Days a record stays on a phone',
    hint: 'From 1 to 14. After that it is deleted, unless it holds work that was not sent.',
  },
  {
    name: 'lockMinutes',
    label: 'Minutes without use before it locks',
    hint: 'From 1 to 30.',
  },
  {
    name: 'passcodeTries',
    label: 'Wrong passcodes in a row before it erases itself',
    hint: 'From 5 to 10. Work that was not sent is erased too.',
  },
] as const;

/** The number typed. Anything else becomes one the contract refuses, in the same words as one out of range. */
const wholeOf = (typed: string) => (/^\d{1,3}$/.test(typed.trim()) ? Number(typed) : -1);

/** Each kind is a line of its own, so that two people switching different ones off keep both. */
const linesOf = (kinds: readonly string[]) => kinds.map((key) => ({ key }));

const saveSettings = keepingOthers<
  FieldSettings,
  PhoneRules & { kindsOff: readonly { readonly key: string }[] }
>({
  load: loadSettings,
  input: ({ holdDays, lockMinutes, passcodeTries, photos, kinds }) => ({
    holdDays,
    lockMinutes,
    passcodeTries,
    photos,
    kindsOff: linesOf(kinds.filter((kind) => !kind.on).map(({ kind }) => kind)),
  }),
  send: ({ kindsOff, ...rules }, options) =>
    call(
      setFieldSettings,
      { body: { ...rules, kindsOff: kindsOff.map(({ key }) => key) } },
      options,
    ),
});

const typedOf = ({ holdDays, lockMinutes, passcodeTries }: FieldSettings) => ({
  holdDays: String(holdDays),
  lockMinutes: String(lockMinutes),
  passcodeTries: String(passcodeTries),
});

const kindsOn = ({ kinds }: FieldSettings) =>
  kinds.filter((kind) => kind.on).map(({ kind }) => kind);

function Form({ settings }: { settings: FieldSettings }) {
  const [copy, setCopy] = useState(settings);
  const [values, setValues] = useState(() => typedOf(settings));
  const [photos, setPhotos] = useState(settings.photos);
  const [on, setOn] = useState(() => kindsOn(settings));
  const [saved, setSaved] = useState(false);
  const form = useSubmit(['holdDays', 'lockMinutes', 'passcodeTries', 'kindsOff'], async () => {
    setSaved(false);
    const done = await saveSettings(copy, {
      holdDays: wholeOf(values.holdDays),
      lockMinutes: wholeOf(values.lockMinutes),
      passcodeTries: wholeOf(values.passcodeTries),
      photos,
      kindsOff: linesOf(
        settings.kinds.map(({ kind }) => kind).filter((kind) => !on.includes(kind)),
      ),
    });
    // What a colleague saved in the meantime shows here too.
    setCopy(done);
    setValues(typedOf(done));
    setPhotos(done.photos);
    setOn(kindsOn(done));
    setSaved(true);
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="What may go on a phone">
        <div className="flex flex-col gap-5">
          <CheckboxGroup
            legend="Records members may take out"
            name="kinds"
            hint="Switching one off stops new ones being taken out. What is already on a phone can still be sent."
            values={on}
            onValuesChange={setOn}
            options={settings.kinds.map(({ kind, label, tool }) => ({
              value: kind,
              label: `${label} (${tool})`,
            }))}
          />
          <Checkbox label="Members may add photos" checked={photos} onCheckedChange={setPhotos} />
        </div>
      </Panel>
      <Panel title="How long, and how it is locked">
        <div className="flex flex-col gap-5">
          {numbers.map(({ name, label, hint }) => (
            <FormField key={name} id={name} label={label} hint={hint} error={form.errorFor(name)}>
              <Input
                className="w-24"
                inputMode="numeric"
                value={values[name]}
                onChange={(event) => {
                  const typed = event.currentTarget.value;
                  setValues((now) => ({ ...now, [name]: typed }));
                }}
              />
            </FormField>
          ))}
          <p className="text-body text-muted">
            A phone learns of a change the next time it is online. Records already out keep the day
            they were given.
          </p>
        </div>
      </Panel>
      <SaidNotice>{saved ? 'Settings saved.' : ''}</SaidNotice>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadSettings);
  return (
    <WhenLoaded state={state} label="Loading the settings" retry={retry}>
      {(settings) => <Form settings={settings} />}
    </WhenLoaded>
  );
}

export default function SettingsPage() {
  return (
    <Gate permission="field.settings.manage" title="Field App settings">
      <PageHeader
        breadcrumbs={[{ label: 'Field App', to: FIELD_PATH }, { label: 'Settings' }]}
        title="Field App settings"
        description="What members may hold on their phones, for how long, and how it is protected."
      >
        <FieldSections />
      </PageHeader>
      <Notice title="Your data protection assessment has to cover phones">
        <p>
          Field App is the only part of Fairfold that keeps records on a device. The administrator
          guide lists what to say about it.
        </p>
      </Notice>
      <Loaded />
    </Gate>
  );
}
