// SPDX-License-Identifier: AGPL-3.0-or-later

import { DemoPersonas, Link, PageHeading } from '@pixel-scientists/ui';

import { loadPersonas, signInAs } from './demo.ts';

/**
 * The address with no funder in it. Nobody can sign in here, so it says what
 * to open instead; in a hosted demo it also offers the personas (ADR 0051).
 * It is one centred column as wide as the portal's, so the two root pages,
 * and the persona picker on both, line up the same way.
 */
export default function NoFunderPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 py-4 sm:py-10">
      <DemoPersonas app="console" load={loadPersonas} signIn={signInAs} />
      <div className="flex flex-col gap-stack">
        <PageHeading>Use your organisation's link</PageHeading>
        <p className="max-w-prose text-body">
          To sign in to the console, open the link you were given. It ends with the name of your
          organisation, like {window.location.host}/northfield.
        </p>
        <p className="max-w-prose text-body text-muted">
          If you do not have the link, ask the administrator at your organisation.
        </p>
        {import.meta.env.DEV && (
          <p className="text-body">
            <Link to="/dev/components">Component gallery</Link> (development builds only)
          </p>
        )}
      </div>
    </div>
  );
}
