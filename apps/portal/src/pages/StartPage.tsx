// SPDX-License-Identifier: AGPL-3.0-or-later

import { DemoPersonasLink, Link, buttonLook, useDemoTab, useSession } from '@pixel-scientists/ui';

import { Screen } from '../auth/Screen.tsx';
import { PageTitle } from '../apply/parts.tsx';
import { useFunder, useFunderName } from '../funder.tsx';
import { FundingLink } from '../funding/FundingLink.tsx';
import { standaloneLink } from '../links.ts';
import { PageColumn, PageIntro } from '../PageColumn.tsx';
import {
  HOW_APPLYING_WORKS_PATH,
  JOBS_PATH,
  MEMBERSHIP_PATH,
  OPEN_GRANTS_PATH,
  SIGN_IN_PATH,
  SIGN_UP_PATH,
  VOLUNTEER_ROLES_PATH,
} from '../paths.ts';
import { FrontDoor } from '../shell/FrontDoor.tsx';

/** The two ways in, with the one most visitors need first; on a demo, the personas. */
function WaysIn({ first }: { first: 'sign-in' | 'sign-up' }) {
  const demo = useDemoTab();
  const look = (primary: boolean) =>
    buttonLook(primary ? 'primary' : 'secondary', 'w-full sm:w-auto');
  const signIn = (
    <Link key="sign-in" to={SIGN_IN_PATH} {...look(first === 'sign-in')}>
      Sign in
    </Link>
  );
  const signUp = (
    <Link key="sign-up" to={SIGN_UP_PATH} {...look(first === 'sign-up')}>
      Create an account
    </Link>
  );
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      {demo ? (
        <DemoPersonasLink className="w-full sm:w-auto">Choose a persona</DemoPersonasLink>
      ) : first === 'sign-in' ? (
        [signIn, signUp]
      ) : (
        [signUp, signIn]
      )}
    </div>
  );
}

/** What someone who is not signed in sees first: two ways in, and what to expect. */
function Welcome() {
  const demo = useDemoTab();
  const funder = useFunderName() ?? 'the funder';
  return (
    <PageColumn>
      <PageIntro title="Apply for a grant">
        <p>
          You can see which grants {funder} has open before you sign in.
          {demo
            ? ' This is a demo, so to apply you choose a persona to sign in as.'
            : ' To apply, create an account with your email address.'}
        </p>
        {!demo && <p>Setting up takes a few minutes. You only need your email address.</p>}
      </PageIntro>
      <WaysIn first="sign-up" />
      <div className="flex flex-col gap-3">
        <Link to={OPEN_GRANTS_PATH} className={standaloneLink}>
          See open grants
        </Link>
        <FundingLink />
        {/* Outside the funder's address, so the page loads afresh instead of going through its router. */}
        <a href={HOW_APPLYING_WORKS_PATH} className={standaloneLink}>
          Read how applying works
        </a>
      </div>
    </PageColumn>
  );
}

/** What each tool's open pages are called, for a visitor who has not signed in. */
const openSections = [
  {
    id: 'grants',
    label: 'Grants',
    text: 'See the grants that are open, and who can apply.',
    path: OPEN_GRANTS_PATH,
  },
  {
    id: 'volunteers',
    label: 'Volunteer',
    text: 'See the roles we need volunteers for.',
    path: VOLUNTEER_ROLES_PATH,
  },
  {
    id: 'people',
    label: 'Jobs',
    text: 'See the jobs we are recruiting for.',
    path: JOBS_PATH,
  },
  {
    id: 'membership',
    label: 'Membership',
    text: 'See what membership gives you, and what it costs.',
    path: MEMBERSHIP_PATH,
  },
] as const;

/** What a visitor sees where there is more to do here than apply for a grant. */
function Sections({ name, open }: { name: string; open: readonly string[] }) {
  return (
    <PageColumn>
      <PageTitle title={name} />
      <PageIntro title={name}>
        <p>Choose what you came for. You can read about each before you sign in.</p>
      </PageIntro>
      <ul role="list" className="flex flex-col gap-4">
        {openSections
          .filter(({ id }) => open.includes(id))
          .map(({ id, label, text, path }) => (
            <li
              key={id}
              className="flex flex-col gap-1 rounded-lg border border-divider bg-surface p-5 shadow-(--shadow-raised) sm:p-6"
            >
              <Link
                to={path}
                className={`${standaloneLink} text-lg font-semibold [overflow-wrap:anywhere]`}
              >
                {label}
              </Link>
              <p className="text-body text-muted">{text}</p>
            </li>
          ))}
      </ul>
      <FundingLink />
      <WaysIn first="sign-in" />
    </PageColumn>
  );
}

/**
 * What a visitor sees where nothing is open to anyone: a funder between
 * grants, or an organisation that gives none. Neither is told to apply.
 */
function NothingOpen({ name }: { name: string }) {
  return (
    <PageColumn>
      <PageTitle title={name} />
      <PageIntro title={name}>
        <p>
          Nothing is open to apply for or join at the moment. When something opens, you will see it
          here.
        </p>
        <p>If {name} has asked you for something, sign in to find it.</p>
      </PageIntro>
      <WaysIn first="sign-in" />
      <FundingLink />
    </PageColumn>
  );
}

/** The start page for someone not signed in: the grants welcome, or a choice where the organisation has more open than grants. */
function Visitor() {
  const funder = useFunder();
  if (funder?.status !== 'ready') return <Welcome />;
  if (funder.open.length === 0) return <NothingOpen name={funder.name} />;
  return funder.open.some((id) => id !== 'grants') ? (
    <Sections name={funder.name} open={funder.open} />
  ) : (
    <Welcome />
  );
}

/** The funder's front door: the start page for a visitor, and the applicant's own page once signed in. */
export default function StartPage() {
  const { state } = useSession();
  return <Screen kind="open">{state.status === 'ready' ? <FrontDoor /> : <Visitor />}</Screen>;
}
