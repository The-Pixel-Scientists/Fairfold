// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How many people at the grantee's organisation sign a new grant agreement
// (ADR 0121): `/agreement-signing`. Each agreement can ask for a different
// number while it is a draft.

import {
  Button,
  ErrorSummary,
  PageHeader,
  Panel,
  useAnnounce,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { naming, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { signingSettingInputSchema } from '../../contracts/index.ts';
import type { SigningSetting } from '../../contracts/index.ts';
import { ManagePage } from '../programme/Page.tsx';
import { refuseUnless } from '../programme/problems.ts';
import { loadSigningSetting, saveSigningSetting } from './loaders.ts';
import { SIGNATURES_BOX, SignaturesBox, signaturesIn } from './SignaturesBox.tsx';

const TITLE = 'Signing agreements';

function SigningForm({ initial }: { initial: SigningSetting }) {
  const opened = useOpened(initial);
  const announce = useAnnounce();
  const [saved, setSaved] = useState(String(initial.signaturesNeeded));
  const [typed, setTyped] = useState(saved);
  useLeaveGuard(typed !== saved);
  const form = useSubmit(
    [SIGNATURES_BOX],
    naming(
      () => SIGNATURES_BOX,
      async () => {
        const body = { signaturesNeeded: signaturesIn(typed) };
        refuseUnless(signingSettingInputSchema, body, [], () => 0);
        const next = String(
          (await opened((options) => saveSigningSetting(body, options))).signaturesNeeded,
        );
        setTyped(next);
        setSaved(next);
        announce('Saved');
      },
    ),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="New agreements">
        <div className="flex flex-col gap-4">
          <p className="text-body text-muted">
            Each person signs in to the portal as themselves, reads the agreement and signs it. It
            is accepted, and its payments can go, once enough of them have. Ask for two where you
            want a chair and a treasurer, or any two trustees. Fairfold checks that they are
            different people’s accounts, not who holds which role.
          </p>
          <SignaturesBox
            hint="At the grantee's organisation. You can change it on any agreement before you offer it. A grant to one person always takes one."
            error={form.errorFor(SIGNATURES_BOX)}
            value={typed}
            onChange={setTyped}
          />
        </div>
      </Panel>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save
        </Button>
      </div>
    </form>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadSigningSetting);
  return (
    <WhenLoaded state={state} label="Loading how agreements are signed" retry={retry}>
      {(setting) => <SigningForm initial={setting} />}
    </WhenLoaded>
  );
}

export default function AgreementSigningPage() {
  return (
    <ManagePage title={TITLE}>
      <PageHeader
        title={TITLE}
        description="How many people at the grantee's organisation sign a new grant agreement. Agreements already written keep their own number."
      />
      <Loaded />
    </ManagePage>
  );
}
