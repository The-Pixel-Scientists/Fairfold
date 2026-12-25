// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo's personas (ADR 0051), on the root page of the console and the
// portal. It shows nothing at all unless the API lists them, which it does
// only in a hosted demo. A persona of this app signs in with one press; a
// persona of the other app is a link to that app's root page, where its own
// button is. Every card's button looks the same: no persona is the one to pick.

import { useEffect, useState } from 'react';

import { buttonLook } from '../Button.tsx';
import { asProblem } from './problems.ts';

export interface DemoPersonaItem {
  readonly id: string;
  readonly app: 'console' | 'portal';
  readonly tenant: string;
  /** Where in the funder's pages the persona starts. */
  readonly path: string;
  readonly name: string;
  readonly title: string;
  readonly summary: string;
  /** The root page of the persona's app. */
  readonly start: string;
}

export interface DemoPersonasProps {
  /** The app this page is in. */
  readonly app: 'console' | 'portal';
  /** The personas, or null when this is not a demo. */
  readonly load: () => Promise<readonly DemoPersonaItem[] | null>;
  /** Signs in as the persona, then goes to its first page. Throws the API's problem on failure. */
  readonly signIn: (persona: DemoPersonaItem) => Promise<void>;
}

const OTHER_APP = { console: 'the staff console', portal: 'the portal' } as const;

export function DemoPersonas({ app, load, signIn }: DemoPersonasProps) {
  const [personas, setPersonas] = useState<readonly DemoPersonaItem[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    load().then(
      (found) => {
        if (live) setPersonas(found);
      },
      () => {
        // Not a demo, or the list did not load: the page reads as it always does.
      },
    );
    return () => {
      live = false;
    };
  }, [load]);

  if (personas === null || personas.length === 0) return null;

  const start = (persona: DemoPersonaItem) => {
    if (pending !== null) return;
    setPending(persona.id);
    setProblem(null);
    signIn(persona).catch((error: unknown) => {
      setPending(null);
      setProblem(asProblem(error)?.detail ?? 'That did not work. Try again.');
    });
  };

  return (
    <section aria-labelledby="demo-personas" className="flex flex-col gap-stack">
      {/* React moves it to the head: a demo's made-up funders have no place in search results. */}
      <meta name="robots" content="noindex" />
      <div className="flex flex-col gap-2">
        <h2 id="demo-personas" className="text-lg font-semibold tracking-tight text-ink">
          Try Fairfold as someone else
        </h2>
        <p className="text-body text-muted">
          This is a demo with made-up funders, groups and people. Pick a persona to sign in as them,
          no password needed. Anything you change is wiped overnight.
        </p>
      </div>
      {problem !== null && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <ul className="grid gap-stack sm:grid-cols-2">
        {personas.map((persona) => (
          <li
            key={persona.id}
            className="flex flex-col gap-2 rounded-md border border-edge bg-surface p-4"
          >
            <p className="text-body font-semibold">
              {persona.title}
              <span className="font-normal text-muted"> · {persona.name}</span>
            </p>
            <p className="text-body text-muted">{persona.summary}</p>
            <div className="mt-auto pt-2">
              {persona.app === app ? (
                <button
                  type="button"
                  {...buttonLook('secondary')}
                  aria-disabled={pending !== null}
                  onClick={() => {
                    start(persona);
                  }}
                >
                  {pending === persona.id ? 'Signing in…' : `Sign in as ${persona.name}`}
                </button>
              ) : (
                <a href={persona.start} {...buttonLook('secondary')}>
                  {/* Several cards carry this link, so each says whose it is to a screen reader. */}
                  Open {OTHER_APP[persona.app]}{' '}
                  <span className="sr-only">to sign in as {persona.name}</span>
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
