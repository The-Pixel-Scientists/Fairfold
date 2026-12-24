// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DemoPersonasLink,
  Link,
  PageHeading,
  buttonClassName,
  useDemoTab,
} from '@pixel-scientists/ui';

import { Screen } from './Screen.tsx';

export default function SignedOutPage() {
  const demo = useDemoTab();
  return (
    <Screen kind="account">
      <PageHeading>You have signed out</PageHeading>
      <p className="text-body text-muted">
        Your session has ended on this device. You can close this tab, or sign in again.
      </p>
      <div className="flex flex-wrap gap-2">
        {/* In a demo nobody has a password, so the personas come first. */}
        <DemoPersonasLink />
        <Link to="/sign-in" className={buttonClassName(demo ? 'secondary' : 'primary')}>
          Sign in again
        </Link>
      </div>
    </Screen>
  );
}
