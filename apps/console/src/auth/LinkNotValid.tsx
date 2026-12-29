// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, PageHeading, buttonClassName, useRecordTitle } from '@pixel-scientists/ui';

const TITLE = 'This link does not work';

/** What an emailed-link page says when it has no usable token, which changes nothing and asks for nothing. */
export function LinkNotValid({ askAgainTo }: { askAgainTo: string }) {
  // The browser tab would otherwise name the form this page stands in for, such as "Choose a new password".
  useRecordTitle(TITLE);
  return (
    <>
      <PageHeading>{TITLE}</PageHeading>
      <p className="text-body text-muted">
        It may have been used already, or it may have run out. Use the link in your latest email, or
        ask for a new one.
      </p>
      <div>
        <Link to={askAgainTo} className={buttonClassName('primary')}>
          Ask for a new link
        </Link>
      </div>
    </>
  );
}
