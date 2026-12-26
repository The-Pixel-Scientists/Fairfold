// SPDX-License-Identifier: AGPL-3.0-or-later

import { listPasskeys, removePasskey } from '@pixel-scientists/domain/auth';
import { Button, Dialog, PasskeyList, WhenLoaded, useLoad } from '@pixel-scientists/ui';
import type { PasskeyItem } from '@pixel-scientists/ui';
import { useRef, useState } from 'react';

import { callApi } from '../../api.ts';
import type { StepUp } from '../../platform/team/useStepUp.tsx';
import { Result, Section, focusWhenSettled, useAction } from './parts.tsx';

const loadPasskeys = () => callApi(listPasskeys, {}).then(({ passkeys }) => passkeys);

/**
 * The passkeys somebody already has, to remove. Nothing here adds one: the
 * server does not register or accept passkeys yet, so without any the section
 * does not show.
 */
export function PasskeysSection({ stepUp }: { stepUp: StepUp }) {
  const { state, retry } = useLoad(loadPasskeys);
  const [changed, setChanged] = useState<readonly PasskeyItem[] | null>(null);
  const [message, setMessage] = useState('');
  const [removing, setRemoving] = useState<PasskeyItem | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const removal = useAction(stepUp, 'passkeys');
  const list = changed ?? (state.status === 'ready' ? state.value : []);

  async function remove(passkey: PasskeyItem) {
    setRemoving(null);
    const done = await removal.run(async () => {
      await callApi(removePasskey, { params: { passkeyId: passkey.id } });
      return true;
    });
    if (done === null) return;
    setChanged(list.filter(({ id }) => id !== passkey.id));
    setMessage(`Passkey ${passkey.name} removed.`);
    focusWhenSettled(heading);
  }

  if (state.status !== 'failed' && list.length === 0 && message === '') return null;
  return (
    <Section id="passkeys" title="Passkeys" headingRef={heading}>
      <p className="text-body text-muted">
        A passkey signs you in with your fingerprint, face or screen lock instead of a code.
      </p>
      {removal.summary}
      <Result>{message}</Result>
      <WhenLoaded state={state} label="Loading your passkeys" retry={retry}>
        {() => (
          <PasskeyList
            passkeys={list}
            label="Your passkeys"
            empty={<p>You have no passkeys.</p>}
            onRemove={setRemoving}
          />
        )}
      </WhenLoaded>
      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title="Remove this passkey?"
        description={
          removing === null
            ? undefined
            : `You will no longer be able to sign in with ${removing.name}. You will be asked to confirm it is you.`
        }
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setRemoving(null);
              }}
            >
              Keep passkey
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (removing !== null) void remove(removing);
              }}
            >
              Remove passkey
            </Button>
          </>
        }
      />
    </Section>
  );
}
