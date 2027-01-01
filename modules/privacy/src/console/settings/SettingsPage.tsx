// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  PageHeader,
  Panel,
  SaidNotice,
  Textarea,
  useLeaveGuard,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { getPortalSetting, updatePortalSetting } from '../../contracts/index.ts';
import type { PortalSetting, SavedPortalSetting } from '../../contracts/index.ts';
import { useRead } from '../hooks.ts';
import { Reading } from '../parts.tsx';
import { PrivacySections } from '../PrivacySections.tsx';

const loadSetting = () => call(getPortalSetting, {});

/** What the form holds, without when it was last saved. */
const wordsOf = ({ takesRequests, staffCheck, introduction }: PortalSetting): PortalSetting => ({
  takesRequests,
  staffCheck,
  introduction,
});

function Setting({ initial }: { initial: SavedPortalSetting }) {
  const [saved, setSaved] = useState(() => wordsOf(initial));
  const [draft, setDraft] = useState(saved);
  const opened = useOpened(initial);
  const [done, setDone] = useState(false);
  const dirty =
    draft.takesRequests !== saved.takesRequests ||
    draft.staffCheck !== saved.staffCheck ||
    draft.introduction !== saved.introduction;
  useLeaveGuard(dirty);
  const change = (next: Partial<PortalSetting>) => {
    setDone(false);
    setDraft({ ...draft, ...next });
  };
  const form = useSubmit(['takesRequests', 'staffCheck', 'introduction'], async () => {
    const next = await opened((options) => call(updatePortalSetting, { body: draft }, options));
    setSaved(wordsOf(next));
    setDraft(wordsOf(next));
    setDone(true);
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Requests from the portal">
        <div className="flex max-w-prose flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Checkbox
              id="takesRequests"
              label="Let people send a request from the portal"
              checked={draft.takesRequests}
              onCheckedChange={(takesRequests) => {
                change({ takesRequests });
              }}
              className="self-start"
            />
            <p className="text-sm text-muted">
              Anyone who can sign in to the portal can ask about their own data. Switched off, the
              page tells them to ask you another way, and requests already sent stay open.
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <Checkbox
              id="staffCheck"
              label="Check who they are ourselves as well"
              checked={draft.staffCheck}
              onCheckedChange={(staffCheck) => {
                change({ staffCheck });
              }}
              className="self-start"
            />
            <p className="text-sm text-muted">
              People confirm their password, and their code if they use one, before a request is
              sent. That counts as the identity check unless you tick this. Only ask for more when
              you have a real doubt: the clock runs meanwhile unless you stop it.
            </p>
          </div>
          <FormField
            label="Introduction (optional)"
            id="introduction"
            hint="Your own words at the top of the page, such as who looks after data protection. Leave it empty to use ours."
            error={form.errorFor('introduction')}
          >
            <Textarea
              name="introduction"
              value={draft.introduction}
              onChange={(event) => {
                change({ introduction: event.target.value });
              }}
            />
          </FormField>
        </div>
      </Panel>
      <SaidNotice>{done && !dirty ? 'Settings saved.' : ''}</SaidNotice>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

export function SettingsPage() {
  const { state, reload } = useRead(loadSetting);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="Data protection settings"
        description="How the portal takes requests. How long records are kept is under Settings, Data retention."
      >
        <PrivacySections current="settings" />
      </PageHeader>
      <Reading state={state} label="Loading settings" retry={reload}>
        {(setting) => <Setting initial={setting} />}
      </Reading>
    </div>
  );
}
