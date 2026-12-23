// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  buttonClassName,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Notice,
  useSubmit,
} from '@pixel-scientists/ui';
import { ProblemError } from '@pixel-scientists/domain/api';
import { useEffect, useState } from 'react';

import type { Connection } from './connection.ts';
import { ScreenHeading } from './Frame.tsx';
import type { Phone } from './phone.ts';
import { passcodeProblem } from './vault.ts';
import { PHONE_PATH } from '../paths.ts';

export function SignInLink({ children }: { children: string }) {
  return (
    <Link
      to={`/sign-in?next=${encodeURIComponent(PHONE_PATH)}`}
      className={buttonClassName('primary')}
    >
      {children}
    </Link>
  );
}

/** Chrome's own offer to install the page, which it hands over once. */
interface InstallOffer extends Event {
  prompt(): Promise<unknown>;
}

const installed = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;

function HomeScreen() {
  const [offer, setOffer] = useState<InstallOffer | null>(null);
  useEffect(() => {
    const keep = (event: Event) => {
      event.preventDefault();
      setOffer(event as InstallOffer);
    };
    window.addEventListener('beforeinstallprompt', keep);
    return () => {
      window.removeEventListener('beforeinstallprompt', keep);
    };
  }, []);
  if (installed()) return null;
  return (
    <Notice
      title="Put this page on your home screen first"
      action={
        offer !== null && (
          <Button
            onClick={() => {
              void offer.prompt();
              setOffer(null);
            }}
          >
            Add to home screen
          </Button>
        )
      }
    >
      <p>
        On an iPhone or iPad, open the Share menu and choose Add to Home Screen. On Android, open
        the browser&apos;s menu and choose Add to Home screen or Install app. Then open Field App
        from there and set it up. What you set up in the browser does not follow you to the home
        screen.
      </p>
    </Notice>
  );
}

const why: Partial<Record<Connection['kind'], { title: string; words: string }>> = {
  offline: {
    title: 'You need a signal to set up this phone',
    words: 'Connect to the internet, then open this page again. After that it works without one.',
  },
  elsewhere: {
    title: 'You are signed in to another organisation',
    words: 'Switch to this one in the console, then come back to this page.',
  },
  'no-access': {
    title: 'You cannot use Field App',
    words: 'Ask an administrator at your organisation to give you access.',
  },
};

function Form({ phone, membershipId }: { phone: Phone; membershipId: string }) {
  const [name, setName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [again, setAgain] = useState('');
  const [shown, setShown] = useState(false);
  const form = useSubmit(['name', 'passcode', 'again'], async () => {
    const errors: { field: string; message: string }[] = [];
    if (name.trim() === '') {
      errors.push({
        field: 'body.name',
        message: 'Enter a name for this phone, such as Work phone.',
      });
    }
    const problem = passcodeProblem(passcode);
    if (problem !== null) errors.push({ field: 'body.passcode', message: problem });
    else if (passcode !== again) {
      errors.push({ field: 'body.again', message: 'Type the same passcode in both boxes.' });
    }
    if (errors.length > 0) throw new ProblemError(400, 'Check the form.', { errors });
    await phone.setUp({ name: name.trim(), passcode, membershipId });
    // Asks the browser not to clear this page's storage when space runs short.
    // Not waited for: Firefox asks the member, and may never have an answer.
    navigator.storage.persist().catch(() => undefined);
  });
  const type = shown ? 'text' : 'password';
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="name"
        label="Name this phone"
        hint="So you and your administrator can tell it from others, such as Work phone."
        error={form.errorFor('name')}
      >
        <Input
          value={name}
          maxLength={80}
          autoComplete="off"
          onChange={(event) => {
            setName(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="passcode"
        label="Choose a passcode"
        hint="At least 8 characters, with some letters. Do not use your account password."
        error={form.errorFor('passcode')}
      >
        <Input
          type={type}
          value={passcode}
          autoComplete="new-password"
          onChange={(event) => {
            setPasscode(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id="again" label="Type it again" error={form.errorFor('again')}>
        <Input
          type={type}
          value={again}
          autoComplete="new-password"
          onChange={(event) => {
            setAgain(event.currentTarget.value);
          }}
        />
      </FormField>
      <div>
        <Checkbox label="Show the passcode" checked={shown} onCheckedChange={setShown} />
      </div>
      <Notice tone="warning" title="Nobody can reset this passcode">
        <p>
          It locks what is on the phone, and only you know it. If you forget it, anything you have
          not sent is lost.
        </p>
      </Notice>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {form.pending ? 'Setting up' : 'Set up this phone'}
        </Button>
      </div>
    </form>
  );
}

/** The first screen on a phone that holds nothing. */
export function SetUp({ phone, connection }: { phone: Phone; connection: Connection }) {
  const reason = why[connection.kind];
  return (
    <>
      <ScreenHeading>Set up this phone</ScreenHeading>
      <p className="text-body text-ink">
        Take records out on this phone, fill them in where there is no signal, and send them when
        you have one. What you take out is locked with a passcode and deleted after a few days.
      </p>
      <HomeScreen />
      {reason !== undefined && (
        <Notice tone="warning" title={reason.title}>
          <p>{reason.words}</p>
        </Notice>
      )}
      {connection.kind === 'signed-out' && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-body text-ink">Sign in to your account first.</p>
          <SignInLink>Sign in</SignInLink>
        </div>
      )}
      {connection.kind === 'ready' && <Form phone={phone} membershipId={connection.membershipId} />}
    </>
  );
}
