// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  PageHeader,
  Panel,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { setProposalSettings } from '../contracts/index.ts';
import type { ProposalSettings } from '../contracts/index.ts';
import { loadProposalSettings } from './loaders.ts';
import { INTEGRATIONS_PATH, PROPOSALS_PATH } from './paths.ts';
import { useStepUp } from './parts.tsx';
import { Gate } from './proposal-parts.tsx';

const TITLE = 'Settings for proposed changes';

const numbers = [
  {
    name: 'proposalDays',
    label: 'Days a change waits for a decision',
    hint: 'From 1 to 90. After that it runs out and nobody can make it. Changes already waiting keep the day they were given.',
  },
  {
    name: 'keepDays',
    label: 'Days a settled change is kept',
    hint: 'From 30 to 2,555, which is seven years. The audit log keeps its own record of who decided.',
  },
] as const;

/** The number typed. Anything else becomes one the contract refuses, in the same words as one out of range. */
const wholeOf = (typed: string) => (/^\d{1,4}$/.test(typed.trim()) ? Number(typed) : -1);

function Form({ settings }: { settings: ProposalSettings }) {
  const stepUp = useStepUp();
  const [values, setValues] = useState({
    proposalDays: String(settings.proposalDays),
    keepDays: String(settings.keepDays),
  });
  const [secondPerson, setSecondPerson] = useState(settings.secondPerson);
  const [saved, setSaved] = useState(false);
  const form = useSubmit(['proposalDays', 'keepDays'], async () => {
    setSaved(false);
    const done = await stepUp.run(() =>
      call(setProposalSettings, {
        body: {
          proposalDays: wholeOf(values.proposalDays),
          keepDays: wholeOf(values.keepDays),
          secondPerson,
        },
      }),
    );
    setSaved(done !== null);
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Who decides">
        <div className="flex flex-col gap-3">
          <p className="max-w-prose text-body text-ink">
            Only someone whose role lets them make a change themselves can make it here. You can
            also ask for a second pair of eyes.
          </p>
          <div>
            <Checkbox
              label="Someone other than the member whose agent proposed a change must make it"
              checked={secondPerson}
              onCheckedChange={setSecondPerson}
            />
          </div>
        </div>
      </Panel>
      <Panel title="How long">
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
        </div>
      </Panel>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save settings
        </Button>
        <p role="status" className="text-body text-ink">
          {saved ? 'Settings saved.' : ''}
        </p>
      </div>
      {stepUp.dialog}
    </form>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadProposalSettings);
  return (
    <WhenLoaded state={state} label="Loading the settings" retry={retry}>
      {(settings) => <Form settings={settings} />}
    </WhenLoaded>
  );
}

export default function ProposalSettingsPage() {
  return (
    <Gate permission="connect.clients.manage" title={TITLE}>
      <PageHeader
        breadcrumbs={[
          { label: 'Integrations', to: INTEGRATIONS_PATH },
          { label: 'Changes agents have proposed', to: PROPOSALS_PATH },
          { label: 'Settings' },
        ]}
        title={TITLE}
        description="Which changes agents may propose is chosen tool by tool under Integrations. These rules apply to all of them."
      />
      <Loaded />
    </Gate>
  );
}
