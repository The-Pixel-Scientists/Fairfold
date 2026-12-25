// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  chooseFormats,
  getCalendarLink,
  listPasskeys,
  makeCalendarLink,
  stopCalendarLink,
} from '@pixel-scientists/domain/auth';
import {
  FormatsForm,
  PageHeading,
  SummaryList,
  buttonLook,
  useSession,
} from '@pixel-scientists/ui';
import { CalendarLink, useCalendarParts } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { RefObject } from 'react';

import { callApi } from '../api.ts';
import { Screen } from '../auth/Screen.tsx';
import { useFocusOnChange } from '../auth/useFocusOnChange.ts';
import { PageColumn } from '../PageColumn.tsx';
import { homeCrumb, ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { SIGN_IN_PATH } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { AuthenticatorSection, BackupCodesSection } from './ExtraSecurity.tsx';
import { useStepUp } from './useStepUp.tsx';

const TITLE = 'Your account';
const breadcrumbs = [homeCrumb, { label: TITLE }];
const readPasskeys = () => callApi(listPasskeys, {});

function Passkeys({ onSignedOut }: { onSignedOut: () => void }) {
  const { read, retry } = useRead(readPasskeys);
  return (
    <ReadPage title={TITLE} breadcrumbs={breadcrumbs} read={read} retry={retry}>
      {({ passkeys }) => (
        <>
          <Details passkeyCount={passkeys.length} />
          <Formats />
          <Calendar />
          <Security onSignedOut={onSignedOut} />
        </>
      )}
    </ReadPage>
  );
}

/** Whose number and date formats the applicant sees and types in. */
function Formats() {
  return (
    <section aria-labelledby="formats-heading" className="flex flex-col gap-4">
      <h2 id="formats-heading" className="text-2xl font-semibold text-ink">
        Numbers, dates and times
      </h2>
      <p className="max-w-prose text-lg text-ink">
        Choose the country whose way of writing them you want to see, and to type amounts in.
      </p>
      <FormatsForm save={(formats) => callApi(chooseFormats, { body: { formats } })} />
    </section>
  );
}

/** What they have said they will come to, in the calendar they already use. */
function Calendar() {
  const dates = useCalendarParts('portal');
  if (dates.length === 0) return null;
  return (
    <section aria-labelledby="calendar-heading" className="flex flex-col gap-4">
      <h2 id="calendar-heading" className="text-2xl font-semibold text-ink">
        Your dates in your own calendar
      </h2>
      <CalendarLink
        parts={dates}
        load={() => callApi(getCalendarLink, {})}
        make={() => callApi(makeCalendarLink, {})}
        stop={() => callApi(stopCalendarLink, {})}
      />
    </section>
  );
}

/** The authenticator app and, once there is one, the backup codes. */
function Security({ onSignedOut }: { onSignedOut: () => void }) {
  const { state } = useSession();
  const stepUp = useStepUp();
  if (state.status !== 'ready') return null;
  const hasApp = state.session.mfa === 'complete';
  return (
    <>
      <AuthenticatorSection hasApp={hasApp} stepUp={stepUp} onSignedOut={onSignedOut} />
      {hasApp && <BackupCodesSection stepUp={stepUp} />}
      {stepUp.dialog}
    </>
  );
}

/**
 * A plain link, not the router's: the server has ended every session, so the
 * next page must load fresh and find nobody signed in.
 */
function SignedOutEverywhere({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  const slug = useTenantSlug();
  return (
    <PageColumn>
      <PageHeading ref={heading} className="text-3xl sm:text-4xl">
        You have been signed out
      </PageHeading>
      <p role="status" className="max-w-prose text-lg text-ink">
        Your extra security has changed, so you are signed out everywhere, including here. Sign in
        again to carry on.
      </p>
      <div>
        <a
          href={`/${slug}${SIGN_IN_PATH}?notice=security-changed`}
          {...buttonLook('primary', 'w-full sm:w-auto')}
        >
          Sign in again
        </a>
      </div>
    </PageColumn>
  );
}

function Details({ passkeyCount }: { passkeyCount: number }) {
  const { state } = useSession();
  if (state.status !== 'ready') return null;
  const { session } = state;
  const extra =
    session.mfa === 'complete'
      ? passkeyCount > 0
        ? `On. You have ${String(passkeyCount)} ${passkeyCount === 1 ? 'passkey' : 'passkeys'}.`
        : 'On. You use an authenticator app.'
      : 'Not set up. You can use the account without it.';
  return (
    <SummaryList
      items={[
        {
          term: 'Sign-in email address',
          value: <span className="[overflow-wrap:anywhere]">{session.user.email}</span>,
        },
        { term: 'Password', value: 'Set. We never show it.' },
        { term: 'Extra security (optional)', value: extra },
      ]}
    />
  );
}

/** What is set up on the applicant's account. Only a signed-in applicant reaches it. */
export default function AccountPage() {
  const [ended, setEnded] = useState(false);
  // The page is replaced in place, so focus follows to the new heading.
  const heading = useFocusOnChange<HTMLHeadingElement>(ended);
  return (
    <Screen kind="applicant">
      {ended ? (
        <SignedOutEverywhere heading={heading} />
      ) : (
        <Passkeys
          onSignedOut={() => {
            setEnded(true);
          }}
        />
      )}
    </Screen>
  );
}
