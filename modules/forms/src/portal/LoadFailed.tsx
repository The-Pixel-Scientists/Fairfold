// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, PageHeading, buttonLook, useParams } from '@pixel-scientists/ui';

import { signedInFormPath } from '../contracts/index.ts';
import { useFormsHost } from './host.tsx';

/**
 * A form the API will not show: not yet open, archived, signed-in only,
 * switched off or never there. One page for all, so it tells nobody which. A
 * form that has come to need a sign-in has an address of its own, so every
 * such page offers it. Both links load a new page: this one's router knows
 * no other address.
 */
export function FormNotFound() {
  const { embedded, slug } = useFormsHost();
  const { formId = '' } = useParams();
  return (
    <div className="mx-auto flex max-w-prose flex-col items-start gap-4 py-4 sm:py-10">
      <PageHeading className="text-3xl">We cannot find this form</PageHeading>
      <p className="text-lg text-ink">
        Check the link for typing mistakes. The form may not be open yet, or it may be only for
        people who sign in.
      </p>
      {!embedded && (
        <div className="flex flex-wrap gap-3">
          <a href={`/${slug}${signedInFormPath(formId)}`} {...buttonLook('primary')}>
            Sign in and try again
          </a>
          <a href={`/${slug}/`} {...buttonLook()}>
            Go to the start page
          </a>
        </div>
      )}
    </div>
  );
}

/** The API could not be reached, so nothing is known about the form. */
export function LoadFailed({ retry }: { retry: () => void }) {
  return (
    <div className="mx-auto flex max-w-prose flex-col items-start gap-4 py-4 sm:py-10">
      <PageHeading className="text-3xl">We could not load this form</PageHeading>
      <p className="text-lg text-ink">
        Check that you are online, then try again. Nothing you have typed is lost.
      </p>
      <Button variant="primary" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}
