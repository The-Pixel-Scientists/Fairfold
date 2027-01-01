// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The page that works without a signal (ADR 0080). It is the console's only
// page outside the member screen that shows a record: what it shows comes
// from the phone, behind the phone's own passcode, and never from the
// server. Everything it needs is in this one chunk, because a chunk loaded
// later could not be fetched without a signal.

import { setFormats, type FormatCountry } from '@pixel-scientists/domain/platform';
import {
  Button,
  Dialog,
  LoadingState,
  Notice,
  useLocation,
  useSession,
} from '@pixel-scientists/ui';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { useConnection } from './connection.ts';
import type { Connection } from './connection.ts';
import { Frame, ScreenHeading } from './Frame.tsx';
import { hasWork } from './held.ts';
import { isKept, keepPage } from './keep.ts';
import type { Kept } from './keep.ts';
import type { Phone, PhoneState } from './phone.ts';
import { Records } from './Records.tsx';
import { RecordScreen } from './RecordScreen.tsx';
import { SetUp } from './SetUp.tsx';
import { Unlock } from './Unlock.tsx';
import { useBrowserPhone } from './usePhone.ts';
import { PHONE_PATH } from '../paths.ts';

const TICK_MS = 15_000;
const RETRY_MS = 30_000;

/** Locks the phone when it is left alone, and writes down what was typed before the page goes. */
function useCare(phone: Phone): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const beat = () => {
      setNow(Date.now());
      void phone.tick();
    };
    const seen = () => {
      if (document.visibilityState === 'visible') beat();
      else void phone.write();
    };
    const leave = () => {
      void phone.write();
    };
    const timer = setInterval(beat, TICK_MS);
    window.addEventListener('pointerdown', phone.touch);
    window.addEventListener('keydown', phone.touch);
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pointerdown', phone.touch);
      window.removeEventListener('keydown', phone.touch);
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [phone]);
  return now;
}

/** With no session to say, numbers and dates are written the way the member last chose (ADR 0064). */
function useKeptFormats(kept: FormatCountry | undefined): void {
  const { state } = useSession();
  if (state.status !== 'ready') setFormats({ member: kept ?? null });
}

/** Checks in and sends what is ready each time the server can be reached. */
function useSending(
  phone: Phone,
  slug: string,
  state: PhoneState,
  connection: Connection,
  tries: number,
): void {
  const ready = connection.kind === 'ready';
  const unreached = connection.kind === 'offline' || connection.kind === 'checking';
  const formats = connection.kind === 'ready' ? connection.formats : undefined;
  const { status } = state;
  const stuck = state.status === 'open' && state.held === 'offline';
  useEffect(() => {
    if (!ready || (status !== 'open' && status !== 'locked')) return;
    void phone.checkIn(formats).then(() => phone.send());
  }, [phone, ready, status, tries, formats]);
  useEffect(() => {
    if (ready || unreached || (status !== 'open' && status !== 'locked')) return;
    void phone.eraseIfStopped(slug);
  }, [phone, slug, ready, unreached, status, tries]);
  useEffect(() => {
    if (!ready || !stuck) return undefined;
    const timer = setInterval(() => {
      void phone.send();
    }, RETRY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [phone, ready, stuck]);
}

/** How many records are not sent, on the icon where the phone shows such a number. */
function useBadge(count: number): void {
  useEffect(() => {
    if ('setAppBadge' in navigator) navigator.setAppBadge(count).catch(() => undefined);
  }, [count]);
}

function unsentCount(state: PhoneState): number {
  if (state.status === 'open') return state.records.filter(hasWork).length;
  return state.status === 'locked' ? state.outline.unsent : 0;
}

const wipedWords = {
  stopped: {
    title: 'This phone was stopped',
    words:
      'You or an administrator at your organisation stopped it, so everything on it has been deleted. You can set it up again.',
  },
  tries: {
    title: 'This phone has been erased',
    words: 'Too many wrong passcodes were tried, so everything on it has been deleted.',
  },
  asked: {
    title: 'This phone has been erased',
    words: 'Everything on it has been deleted.',
  },
} as const;

function LockButton({ phone, unwritten }: { phone: Phone; unwritten: boolean }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button
        onClick={() => {
          if (unwritten) setAsking(true);
          else void phone.lock();
        }}
      >
        Lock
      </Button>
      {asking && (
        <Dialog
          open
          onOpenChange={setAsking}
          title="Lock and lose the last change?"
          description="The last thing you changed could not be saved on this phone. Free some space and change it again to keep it."
          actions={
            <>
              <Button
                variant="danger"
                onClick={() => {
                  setAsking(false);
                  void phone.lock();
                }}
              >
                Lock and lose it
              </Button>
              <Button
                variant="primary"
                data-autofocus
                onClick={() => {
                  setAsking(false);
                }}
              >
                Keep it open
              </Button>
            </>
          }
        />
      )}
    </>
  );
}

/** The phone's screens, for a phone already opened. `path` is the page's whole address. */
export function PhoneScreens({ phone, slug, path }: { phone: Phone; slug: string; path: string }) {
  const state = useSyncExternalStore(phone.subscribe, phone.snapshot);
  const owner = state.status === 'open' || state.status === 'locked' ? state.setup : null;
  const { connection, tries } = useConnection(slug, owner?.membershipId ?? null);
  useKeptFormats(owner?.formats);
  const now = useCare(phone);
  const { search } = useLocation();
  const [kept, setKept] = useState<Kept | 'checking'>('checking');
  const online = connection.kind !== 'offline';
  const setUp = owner !== null;
  useSending(phone, slug, state, connection, tries);
  useBadge(unsentCount(state));

  useEffect(() => {
    // Only a phone that is set up keeps the page.
    if (!setUp) return undefined;
    let current = true;
    const check = online
      ? keepPage(path)
      : isKept(path).then((there): Kept => (there ? 'ready' : 'failed'));
    void check.then((result) => {
      if (current) setKept(result);
    });
    return () => {
      current = false;
    };
  }, [path, online, setUp]);

  const chosen = new URLSearchParams(search).get('record');
  const held =
    state.status === 'open' ? state.records.find(({ packet }) => packet.id === chosen) : undefined;

  return (
    <Frame
      connection={connection}
      actions={
        state.status === 'open' && (
          <LockButton phone={phone} unwritten={state.saving === 'failed'} />
        )
      }
    >
      {state.status === 'opening' && <LoadingState label="Opening Field App" />}
      {state.status === 'new' && <SetUp phone={phone} connection={connection} />}
      {state.status === 'wiped' && (
        <>
          <ScreenHeading>{wipedWords[state.why].title}</ScreenHeading>
          <p className="text-body text-ink">{wipedWords[state.why].words}</p>
          <div>
            <Button
              variant="primary"
              onClick={() => {
                void phone.start();
              }}
            >
              Set up this phone
            </Button>
          </div>
        </>
      )}
      {state.status === 'locked' && (
        <Unlock phone={phone} setup={state.setup} outline={state.outline} now={now} />
      )}
      {state.status === 'open' &&
        (held === undefined ? (
          <Records
            key="records"
            phone={phone}
            state={state}
            connection={connection}
            kept={kept}
            now={now}
          />
        ) : (
          <RecordScreen
            key={held.packet.id}
            phone={phone}
            held={held}
            state={state}
            connection={connection}
            now={now}
          />
        ))}
    </Frame>
  );
}

/** Tells the browser this page can go on the home screen, and under what name. */
function HeadLinks({ path }: { path: string }) {
  return (
    <>
      <link rel="manifest" href={`${path}/app.json`} />
      <link rel="apple-touch-icon" href="/field-icon-180.png" />
      <meta name="apple-mobile-web-app-title" content="Field App" />
      <meta name="mobile-web-app-capable" content="yes" />
    </>
  );
}

const closed: Connection = { kind: 'checking' };

export default function PhonePage() {
  // The whole address, since a service worker and its cache go by it.
  const [slug] = useState(() => window.location.pathname.split('/')[1] ?? '');
  const path = `/${slug}${PHONE_PATH}`;
  const opened = useBrowserPhone(slug);
  if (opened.status === 'ready') {
    return (
      <>
        <HeadLinks path={path} />
        <PhoneScreens phone={opened.phone} slug={slug} path={path} />
      </>
    );
  }
  return (
    <Frame connection={closed}>
      <HeadLinks path={path} />
      {opened.status === 'opening' && <LoadingState label="Opening Field App" />}
      {opened.status === 'elsewhere' && (
        <>
          <ScreenHeading>Field App is open in another tab</ScreenHeading>
          <p className="text-body text-ink">
            Close the other one and this page carries on by itself. Only one can be open, so that
            nothing you write is overwritten.
          </p>
        </>
      )}
      {opened.status === 'unsupported' && (
        <>
          <ScreenHeading>This browser cannot keep records</ScreenHeading>
          <Notice tone="warning" title="Try another window or browser">
            <p>
              Private windows and older browsers cannot store what Field App needs. Open this page
              in an ordinary window of an up-to-date Safari, Chrome, Edge or Firefox.
            </p>
          </Notice>
        </>
      )}
    </Frame>
  );
}
