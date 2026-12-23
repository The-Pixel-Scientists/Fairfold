// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, Checkbox, Dialog, FormField, Input, Notice } from '@pixel-scientists/ui';
import { useState } from 'react';
import type { SubmitEvent } from 'react';

import { ScreenHeading } from './Frame.tsx';
import type { Outline, Phone } from './phone.ts';
import type { Setup } from './store.ts';
import { counted, untilWords } from '../words.ts';

function Erase({ phone, unsent, onClose }: { phone: Phone; unsent: number; onClose: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title="Erase everything on this phone?"
      description={
        unsent === 0
          ? 'Every record is deleted from the phone. Nothing is waiting to be sent. You can set the phone up again with a new passcode.'
          : `${counted(unsent, 'record has', 'records have')} work that was never sent. It is lost for good. You can then set the phone up again with a new passcode.`
      }
      actions={
        <>
          <Button data-autofocus onClick={onClose}>
            Keep everything
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              void phone.eraseAll();
            }}
          >
            Erase everything
          </Button>
        </>
      }
    />
  );
}

/** Asks for the passcode, and says what is waiting without saying what it is. */
export function Unlock({
  phone,
  setup,
  outline,
  now,
}: {
  phone: Phone;
  setup: Setup;
  outline: Outline;
  now: number;
}) {
  const [passcode, setPasscode] = useState('');
  const [shown, setShown] = useState(false);
  const [trying, setTrying] = useState(false);
  const [erasing, setErasing] = useState(false);
  const left = setup.rules.passcodeTries - setup.wrongTries;
  const problem =
    setup.wrongTries === 0
      ? undefined
      : `That passcode is not right. After ${counted(left, 'more wrong try', 'more wrong tries')} the phone erases everything on it.`;

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (trying || passcode === '') return;
    setTrying(true);
    try {
      if ((await phone.unlock(passcode)) === 'wrong') {
        setPasscode('');
        document.getElementById('passcode')?.focus();
      }
    } finally {
      setTrying(false);
    }
  };

  return (
    <>
      <ScreenHeading>{setup.name} is locked</ScreenHeading>
      {outline.unsent > 0 ? (
        <Notice
          tone="warning"
          title={`${counted(outline.unsent, 'record has', 'records have')} not been sent`}
        >
          <p>Unlock the phone where there is a signal to send what is ready.</p>
        </Notice>
      ) : (
        <p className="text-body text-ink">
          {outline.total === 0
            ? 'There are no records on this phone.'
            : `${counted(outline.total, 'record is', 'records are')} on this phone, and nothing is waiting to be sent.`}
          {outline.firstEnds !== null &&
            ` The first is deleted ${untilWords(outline.firstEnds, now)}.`}
        </p>
      )}
      <form
        noValidate
        onSubmit={(event) => {
          void submit(event);
        }}
        className="flex flex-col gap-5"
      >
        <FormField
          id="passcode"
          label="Passcode for this phone"
          hint="The one you chose for this phone, not your account password."
          error={problem}
        >
          <Input
            type={shown ? 'text' : 'password'}
            value={passcode}
            autoComplete="current-password"
            onChange={(event) => {
              setPasscode(event.currentTarget.value);
            }}
          />
        </FormField>
        <p role="status" className="sr-only">
          {trying ? 'Checking the passcode' : (problem ?? '')}
        </p>
        <div>
          <Checkbox label="Show the passcode" checked={shown} onCheckedChange={setShown} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" aria-disabled={trying || undefined}>
            {trying ? 'Unlocking' : 'Unlock'}
          </Button>
          <Button
            variant="quiet"
            onClick={() => {
              setErasing(true);
            }}
          >
            I have forgotten it
          </Button>
        </div>
      </form>
      {erasing && (
        <Erase
          phone={phone}
          unsent={outline.unsent}
          onClose={() => {
            setErasing(false);
          }}
        />
      )}
    </>
  );
}
