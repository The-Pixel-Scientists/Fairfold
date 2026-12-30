// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  csvDay,
  todayIn,
  setFormats,
  wordFor,
  wordingOf,
  type WordingKey,
} from '@pixel-scientists/domain/platform';
import type { Currency } from '@pixel-scientists/domain/platform';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import { TimeoutDialog } from './TimeoutDialog.tsx';
import { hasPermission } from './types.ts';
import type { SessionData, SessionState } from './types.ts';

/** How long before the session ends the warning appears (ADR 0010). */
const WARN_BEFORE_MS = 2 * 60 * 1000;

export interface SessionContextValue {
  state: SessionState;
  /** Read the session again without showing a loading state. Rejects, and keeps the state, when it cannot be read. */
  refresh: () => Promise<void>;
  /** Read the session again from the start, as the first load does. A failure shows as the `failed` state. */
  reload: () => void;
  /** Use a session the API has just returned, after sign-in, a code or a switch of funder. */
  setSession: (session: SessionData) => void;
  /** End the session. Rejects, and keeps the session, when the API cannot be reached. */
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** The state once the session has been read: a session, or nobody. A session that is gone after one was held has timed out. */
function stateFor(session: SessionData | null, previous: SessionState): SessionState {
  if (session !== null) return { status: 'ready', session };
  return { status: 'signed-out', reason: previous.status === 'ready' ? 'timeout' : null };
}

const failedBy = (error: unknown): SessionState => ({
  status: 'failed',
  busy: error instanceof ProblemError && error.status === 429,
});

/** Numbers and dates follow the session before anything is drawn from it (ADR 0064). */
function useFormatsOf(session: SessionData | null) {
  setFormats({
    member: session?.formats?.own ?? null,
    organisation: session?.formats?.organisation ?? null,
  });
}

export interface SessionProviderProps {
  /**
   * Reads the session: the session, or null when nobody is signed in. Throw
   * when it cannot be read. Define it once, outside any component.
   */
  load: () => Promise<SessionData | null>;
  /** Ends the session in the API. Define it once, outside any component. */
  signOut: () => Promise<void>;
  /** Leaves out the warning before the session ends, for a page that works without a session. */
  quiet?: boolean;
  children: ReactNode;
}

/**
 * Holds the session for the app: loads it, and keeps its time. Two minutes
 * before it ends from inactivity (`expiresAt`), a dialog offers to keep the
 * person signed in; when time runs out the state becomes `signed-out` with
 * the reason `timeout`. Pages read the state with useSession().
 */
export function SessionProvider({
  load,
  signOut: endSession,
  quiet = false,
  children,
}: SessionProviderProps) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  useFormatsOf(state.status === 'ready' ? state.session : null);

  const refresh = useCallback(async () => {
    const session = await load();
    setState((previous) => stateFor(session, previous));
  }, [load]);

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    refresh().catch((error: unknown) => {
      setState(failedBy(error));
    });
  }, [refresh]);

  useEffect(() => {
    let current = true;
    load().then(
      (session) => {
        if (current) setState((previous) => stateFor(session, previous));
      },
      (error: unknown) => {
        if (current) setState(failedBy(error));
      },
    );
    return () => {
      current = false;
    };
  }, [load]);

  const setSession = useCallback((session: SessionData) => {
    setState({ status: 'ready', session });
  }, []);

  const signOut = useCallback(async () => {
    await endSession();
    setState({ status: 'signed-out', reason: 'signed-out' });
  }, [endSession]);

  const expire = useCallback(() => {
    setState({ status: 'signed-out', reason: 'timeout' });
  }, []);

  const session = state.status === 'ready' ? state.session : null;
  const expiresAt = session === null ? Number.NaN : Date.parse(session.expiresAt);
  const deadline = Number.isNaN(expiresAt) ? null : expiresAt;
  const now = useClock(deadline, expire);
  const remainingMs = deadline === null ? 0 : deadline - now;
  // A session waiting for MFA cannot be extended, so it is not warned about.
  const warn =
    !quiet &&
    session !== null &&
    (session.mfa === 'complete' || session.mfa === 'not_required') &&
    remainingMs > 0 &&
    remainingMs <= WARN_BEFORE_MS;

  const value = useMemo(
    () => ({ state, refresh, reload, setSession, signOut }),
    [state, refresh, reload, setSession, signOut],
  );

  return (
    <SessionContext.Provider value={value}>
      {children}
      <TimeoutDialog open={warn} remainingMs={remainingMs} onStay={refresh} onSignOut={signOut} />
    </SessionContext.Provider>
  );
}

/** The longest wait a timer takes; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The current time, kept fresh for a session that ends at `deadline`: it
 * changes when the warning is due and then every second, and calls `onExpire`
 * at the deadline. A tab that was asleep checks the clock when it wakes.
 */
function useClock(deadline: number | null, onExpire: () => void): number {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (deadline === null) return undefined;
    const end = deadline;
    let timer: ReturnType<typeof setTimeout>;

    function schedule() {
      const remaining = end - Date.now();
      const wait =
        remaining > WARN_BEFORE_MS ? remaining - WARN_BEFORE_MS : Math.min(remaining, 1000);
      timer = setTimeout(tick, Math.min(Math.max(wait, 0), MAX_TIMER_MS));
    }

    function tick() {
      const current = Date.now();
      if (current >= end) {
        onExpire();
        return;
      }
      setNow(current);
      schedule();
    }

    function wake() {
      if (document.visibilityState !== 'visible') return;
      clearTimeout(timer);
      tick();
    }

    schedule();
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [deadline, onExpire]);

  return now;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside a SessionProvider.');
  return value;
}

/** The signed-in person's address, or null outside a session or before one is read. */
export function useSignedInEmail(): string | null {
  const value = useContext(SessionContext);
  return value?.state.status === 'ready' ? value.state.session.user.email : null;
}

/** The active funder's base currency: pounds outside a session, or where the API does not report it. */
export function useBaseCurrency(): Currency {
  const value = useContext(SessionContext);
  return (value?.state.status === 'ready' ? value.state.session.baseCurrency : undefined) ?? 'GBP';
}

/** True when the signed-in person holds the permission in the active funder. */
export function useCan(permission: string): boolean {
  const { state } = useSession();
  return state.status === 'ready' && hasPermission(state.session, permission);
}

/**
 * The funder's word for a key of the wording catalogue: its own where it has
 * set one, or the shipped default. Outside a session, and before one is
 * read, every key gives its default.
 */
export function useWording(): (key: WordingKey) => string {
  const value = useContext(SessionContext);
  const entries = value?.state.status === 'ready' ? value.state.session.wording : undefined;
  return useMemo(() => {
    // The API sends only keys the catalogue has; wordFor() ignores any other.
    const wording = wordingOf(entries as Parameters<typeof wordingOf>[0]);
    return (key: WordingKey) => wordFor(wording, key);
  }, [entries]);
}

/** The active funder's time zone, or `fallback` where the session does not say. */
export function useTenantTimeZone(fallback = 'Europe/London'): string {
  const value = useContext(SessionContext);
  const zone = value?.state.status === 'ready' ? value.state.session.timeZone : undefined;
  return zone ?? fallback;
}

/**
 * Today where the active funder is, as `2026-06-02`: the day a date box starts
 * on and an "Overdue" is worked out from, for a member anywhere (#924).
 */
export function useTenantToday(): string {
  return todayIn(useTenantTimeZone());
}

/**
 * The day a moment fell on where the active funder is, as `2026-06-02`: a
 * moment cut to its first ten letters is the day in UTC, which in a British
 * summer is the day before for the first hour after midnight. Nothing for a
 * moment that cannot be read.
 */
export function useTenantDay(): (moment: string | Date) => string {
  const timeZone = useTenantTimeZone();
  return useCallback((moment: string | Date) => csvDay(moment, timeZone), [timeZone]);
}
