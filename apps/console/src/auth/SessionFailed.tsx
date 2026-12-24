// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, PageHeading } from '@pixel-scientists/ui';

/** Said in place of a page when the session could not be read: why, as far as is known, and a way to try again. */
export function SessionFailed({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
  return (
    <>
      <PageHeading>We could not check your session</PageHeading>
      <p className="text-body text-muted">
        {busy
          ? 'There have been too many requests from you or from your office. Wait a minute, then try again.'
          : 'Check your connection, then try again.'}{' '}
        If this keeps happening, tell your administrator.
      </p>
      <div>
        <Button variant="primary" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </>
  );
}
