// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo's personas (ADR 0051), on the root page of the console and the
// portal. It shows nothing at all unless the API lists them, which it does
// only in a hosted demo. A persona of this app signs in with one press; a
// persona of the other app is a link to that app's root page, where its own
// button is. Every card's button looks the same: no persona is the one to pick.
//
// A link can choose for the visitor: `/?as=programme-manager&open=/payments`
// signs in as that persona and opens that page, so a page about a feature can
// lead straight to it. `as` is a persona's id and `open` a path inside the
// workspace's pages; without `open` the persona's own first page opens. Anything
// else in either is ignored, and the visitor chooses as usual.

import { useCallback, useEffect, useState } from 'react';

import { buttonLook } from '../Button.tsx';
import { isAppPath } from '../router/paths.ts';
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

/** The persona a link asks for, set to start on the page it asks for, or null when it asks for none. */
export function linkedPersona(
  personas: readonly DemoPersonaItem[],
  search: string,
): DemoPersonaItem | null {
  const query = new URLSearchParams(search);
  const persona = personas.find(({ id }) => id === query.get('as'));
  if (persona === undefined) return null;
  const open = query.get('open');
  return open !== null && isAppPath(open) ? { ...persona, path: open } : persona;
}

const OTHER_APP = { console: 'the staff console', portal: 'the portal' } as const;

export function DemoPersonas({ app, load, signIn }: DemoPersonasProps) {
  const [personas, setPersonas] = useState<readonly DemoPersonaItem[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [linked, setLinked] = useState<DemoPersonaItem | null>(null);

  const start = useCallback(
    (persona: DemoPersonaItem) => {
      setPending(persona.id);
      setProblem(null);
      signIn(persona).catch((error: unknown) => {
        setPending(null);
        setLinked(null);
        setProblem(asProblem(error)?.detail ?? 'That did not work. Try again.');
      });
    },
    [signIn],
  );

  useEffect(() => {
    let live = true;
    load().then(
      (found) => {
        if (!live) return;
        setPersonas(found);
        const persona = linkedPersona(found ?? [], window.location.search);
        if (persona === null) return;
        setLinked(persona);
        if (persona.app === app) start(persona);
        // The other app's root page reads the same link. Replacing this page keeps Back working.
        else window.location.replace(`${persona.start}${window.location.search}`);
      },
      () => {
        // Not a demo, or the list did not load: the page reads as it always does.
      },
    );
    return () => {
      live = false;
    };
  }, [app, load, start]);

  if (personas === null || personas.length === 0) return null;

  if (linked !== null) {
    return (
      <>
        <meta name="robots" content="noindex" />
        <p role="status" className="text-body">
          Opening the demo as {linked.name}, {linked.title.toLowerCase()}…
        </p>
      </>
    );
  }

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
                    if (pending === null) start(persona);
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
