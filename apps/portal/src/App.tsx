// SPDX-License-Identifier: AGPL-3.0-or-later

import { NotFoundPage, Router, SessionProvider, useSession } from '@pixel-scientists/ui';
import type { PageDefinition, RouteDefinition } from '@pixel-scientists/ui';
import { Suspense, lazy, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';

import { PREFERENCES_PATH, PreferencesPage } from '@pixel-scientists/party/portal';
import { endSession, loadSession } from './api.ts';
import { applyRoutes } from './apply/routes.ts';
import JoinBoardPage from './board/JoinBoardPage.tsx';
import { BOARD_JOIN_PATH } from './board/paths.ts';
import { boardRoutes } from './board/routes.ts';
import { yourDataRoutes } from './your-data/routes.ts';
import { PublicFormRouter, isPublicFormPath } from './embed/PublicFormRouter.tsx';
import { formsRoutes } from './forms/routes.tsx';
import AccountPage from './account/AccountPage.tsx';
import EmailChangePage from './account/EmailChangePage.tsx';
import CheckEmailPage from './auth/CheckEmailPage.tsx';
import CompleteSignUpPage from './auth/CompleteSignUpPage.tsx';
import EnterCodePage from './auth/EnterCodePage.tsx';
import ForgotPasswordPage from './auth/ForgotPasswordPage.tsx';
import ForgotPasswordSentPage from './auth/ForgotPasswordSentPage.tsx';
import ResetPasswordPage from './auth/ResetPasswordPage.tsx';
import { Screen } from './auth/Screen.tsx';
import SignedOutPage from './auth/SignedOutPage.tsx';
import SignInPage from './auth/SignInPage.tsx';
import SignUpPage from './auth/SignUpPage.tsx';
import OpenGrantPage from './browse/OpenGrantPage.tsx';
import OpenGrantsPage from './browse/OpenGrantsPage.tsx';
import WhichGrantPage from './browse/WhichGrantPage.tsx';
import { FunderProvider, useFunder } from './funder.tsx';
import { fundingRoutes } from './funding/routes.ts';
import { PageColumn } from './PageColumn.tsx';
import { hasId } from './params.ts';
import NoFunderPage from './pages/NoFunderPage.tsx';
import { pageLoadErrorPage } from './pages/PageLoadErrorPage.tsx';
import StartPage from './pages/StartPage.tsx';
import UnknownFunderPage from './pages/UnknownFunderPage.tsx';
import FutureFundingPage from './party/FutureFundingPage.tsx';
import OrganisationPage from './party/OrganisationPage.tsx';
import OrganisationsPage from './party/OrganisationsPage.tsx';
import ProfilePage from './party/ProfilePage.tsx';
import { homeCrumb } from './party/parts.tsx';
import {
  ACCOUNT_PATH,
  ENTER_CODE_PATH,
  ADD_ORGANISATION_PATH,
  CHECK_EMAIL_PATH,
  COMPLETE_SIGN_UP_PATH,
  EMAIL_CHANGE_PATH,
  FORGOT_PASSWORD_PATH,
  FUTURE_FUNDING_PATH,
  HOME_PATH,
  HOW_APPLYING_WORKS_PATH,
  JOBS_PATH,
  JOB_PATH,
  MEMBERSHIP_PATH,
  OPEN_GRANTS_PATH,
  OPEN_GRANT_PATH,
  WHICH_GRANT_PATH,
  ORGANISATIONS_PATH,
  ORGANISATION_PATH,
  PASSWORD_RESET_SENT_PATH,
  PROFILE_PATH,
  PUBLIC_DIRECTORY_PATH,
  RESET_PASSWORD_PATH,
  SIGNED_OUT_PATH,
  SIGN_IN_PATH,
  SIGN_UP_PATH,
  VOLUNTEER_ROLES_PATH,
  VOLUNTEER_ROLE_PATH,
} from './paths.ts';
import { FitDraftProvider } from './browse/fitDraft.tsx';
import JobPage from './jobs/JobPage.tsx';
import JobsPage from './jobs/JobsPage.tsx';
import { jobRoutes } from './jobs/routes.ts';
import MembershipPage from './membership/MembershipPage.tsx';
import { membershipRoutes } from './membership/routes.ts';
import { routesFor, toolRoutes } from './shell/gate.tsx';
import {
  boardModule,
  formsModule,
  grantsModule,
  membershipModule,
  peopleModule,
  volunteersModule,
  yourDataModule,
} from './shell/modules.ts';
import { PortalCss } from './shell/PortalCss.tsx';
import { PortalShell } from './shell/PortalShell.tsx';
import { productName } from './product.ts';
import { TenantProvider, tenantSlugOf } from './tenant.ts';
import { RefereeRouter, isRefereePath } from './referee/RefereeRouter.tsx';
import { UnsubscribeApp, isUnsubscribePath } from './unsubscribe/index.tsx';
import OpenRolePage from './volunteering/OpenRolePage.tsx';
import OpenRolesPage from './volunteering/OpenRolesPage.tsx';
import { volunteeringRoutes } from './volunteering/routes.ts';
import { VoteRouter, isVotePath } from './votes/VoteRouter.tsx';
import { StartPageNameContext } from './PortalBreadcrumbs.tsx';
import { useStartPageName } from './shell/startPage.ts';

/**
 * Pages outside any funder's address. The first segment of each path must be
 * in `reservedSlugs`, or a funder could take the slug and shadow the page.
 */
export const topLevelRoutes: readonly RouteDefinition[] = [
  {
    path: HOME_PATH,
    title: "Use your funder's link",
    // In the main bundle: a demo's visitors start here, and a page asked for later costs them a wait.
    component: NoFunderPage,
  },
  {
    path: HOW_APPLYING_WORKS_PATH,
    title: 'How applying works',
    load: () => import('./pages/HowApplyingWorksPage.tsx'),
  },
];

/**
 * Pages under `/<slug>/`, which the router sees without the slug. They are in
 * the main bundle, not loaded on demand, so a weak connection cannot stop an
 * applicant at the door.
 */
const ownRoutes: readonly RouteDefinition[] = [
  { path: HOME_PATH, title: 'Apply for a grant', component: StartPage },
  { path: OPEN_GRANTS_PATH, title: 'Open grants', component: OpenGrantsPage },
  {
    path: OPEN_GRANT_PATH,
    title: 'Open grant',
    params: hasId('roundId'),
    component: OpenGrantPage,
  },
  { path: WHICH_GRANT_PATH, title: 'Check which grants fit you', component: WhichGrantPage },
  { path: VOLUNTEER_ROLES_PATH, title: 'Volunteer', component: OpenRolesPage },
  {
    path: VOLUNTEER_ROLE_PATH,
    title: 'Volunteering role',
    params: hasId('roleId'),
    component: OpenRolePage,
  },
  { path: JOBS_PATH, title: 'Jobs', component: JobsPage },
  { path: JOB_PATH, title: 'Job', params: hasId('vacancyId'), component: JobPage },
  { path: MEMBERSHIP_PATH, title: 'Membership', component: MembershipPage },
  {
    path: PUBLIC_DIRECTORY_PATH,
    title: 'Find a member',
    load: () => import('./membership/PublicDirectoryPage.tsx'),
  },
  ...fundingRoutes,
  { path: SIGN_UP_PATH, title: 'Create your account', component: SignUpPage },
  { path: CHECK_EMAIL_PATH, title: 'Check your email', component: CheckEmailPage },
  { path: COMPLETE_SIGN_UP_PATH, title: 'Set your password', component: CompleteSignUpPage },
  { path: SIGN_IN_PATH, title: 'Sign in', component: SignInPage },
  { path: ENTER_CODE_PATH, title: 'Enter your code', component: EnterCodePage },
  { path: FORGOT_PASSWORD_PATH, title: 'Reset your password', component: ForgotPasswordPage },
  {
    path: PASSWORD_RESET_SENT_PATH,
    title: 'Check your email',
    component: ForgotPasswordSentPage,
  },
  { path: RESET_PASSWORD_PATH, title: 'Choose a new password', component: ResetPasswordPage },
  { path: SIGNED_OUT_PATH, title: 'You have signed out', component: SignedOutPage },
  { path: ACCOUNT_PATH, title: 'Your account', component: AccountPage },
  { path: EMAIL_CHANGE_PATH, title: 'Confirm your new email address', component: EmailChangePage },
  { path: PROFILE_PATH, title: 'Your details', component: ProfilePage },
  { path: ORGANISATIONS_PATH, title: 'Your organisations', component: OrganisationsPage },
  { path: ADD_ORGANISATION_PATH, title: 'Add your organisation', component: OrganisationPage },
  {
    path: ORGANISATION_PATH,
    title: 'Change organisation details',
    params: hasId('organisationId'),
    component: OrganisationPage,
  },
  { path: FUTURE_FUNDING_PATH, title: 'Future funding', component: FutureFundingPage },
  { path: PREFERENCES_PATH, title: 'How we contact you', component: PreferencesRoute },
  { path: BOARD_JOIN_PATH, title: 'Join your board pages', component: JoinBoardPage },
];

function PreferencesRoute() {
  const label = useContext(StartPageNameContext);
  return (
    <Screen kind="applicant">
      <PreferencesPage breadcrumbs={[{ ...homeCrumb, label }, { label: 'How we contact you' }]} />
    </Screen>
  );
}

/** The tools whose pages come and go with the session. */
const tools = [
  toolRoutes(grantsModule, applyRoutes),
  toolRoutes(formsModule, formsRoutes),
  toolRoutes(boardModule, boardRoutes),
  toolRoutes(volunteersModule, volunteeringRoutes),
  toolRoutes(peopleModule, jobRoutes),
  toolRoutes(membershipModule, membershipRoutes),
  toolRoutes(yourDataModule, yourDataRoutes),
];

function TenantNotFound() {
  return (
    <Screen kind="open">
      <PageColumn>
        <NotFoundPage />
      </PageColumn>
    </Screen>
  );
}

const tenantNotFound: PageDefinition = { title: 'Page not found', component: TenantNotFound };
const unknownFunder: PageDefinition = {
  title: 'We cannot find this funder',
  component: UnknownFunderPage,
};
/** A funder that does not exist has no pages. */
const noRoutes: readonly RouteDefinition[] = [];

function TopLayout({ children }: { children: ReactNode }) {
  return <PortalShell>{children}</PortalShell>;
}

/** The frame of a form anyone can answer, in the funder's own stylesheet when it has one. */
function PublicFormLayout({ children }: { children: ReactNode }) {
  return (
    <PortalShell>
      <PortalCss />
      {children}
    </PortalShell>
  );
}

/** What every router under a funder's address shares. */
const sharedProps = (slug: string) => ({
  errorPage: pageLoadErrorPage,
  basePath: `/${slug}`,
  titleSuffix: productName,
});

/** The funder's pages, less those of any tool the session does not show. */
function TenantRouter({ slug }: { slug: string }) {
  const { state } = useSession();
  const startPage = useStartPageName();
  const routes = useMemo(
    () =>
      routesFor(state, ownRoutes, tools).map((route) =>
        // Said on arriving, and shown in the browser's tab, so it is the page's own name.
        route.path === HOME_PATH ? { ...route, title: startPage } : route,
      ),
    [state, startPage],
  );
  return (
    <StartPageNameContext value={startPage}>
      <FitDraftProvider>
        <Router routes={routes} notFound={tenantNotFound} {...sharedProps(slug)} />
      </FitDraftProvider>
    </StartPageNameContext>
  );
}

/** The funder's pages, or the one page that says the funder cannot be found. */
function FunderRouter({ slug }: { slug: string }) {
  const funder = useFunder();
  if (funder?.status === 'missing') {
    return (
      <Router
        key="missing"
        routes={noRoutes}
        notFound={unknownFunder}
        layout={TopLayout}
        {...sharedProps(slug)}
      />
    );
  }
  // A form anyone can answer, a vote and a referee's page read no session and set no cookie.
  if (isPublicFormPath(slug, window.location.pathname)) {
    return <PublicFormRouter slug={slug} embedded={false} layout={PublicFormLayout} />;
  }
  if (isVotePath(slug, window.location.pathname)) {
    return <VoteRouter slug={slug} layout={TopLayout} />;
  }
  if (isRefereePath(slug, window.location.pathname)) {
    return <RefereeRouter slug={slug} layout={TopLayout} />;
  }
  return (
    <SessionProvider load={loadSession} signOut={endSession}>
      <TenantRouter slug={slug} />
    </SessionProvider>
  );
}

/**
 * Design previews of screens not built yet: under /dev/preview in development,
 * and the whole app in a demo build (`vite build --mode demo`), which the
 * product site hosts. The production build drops them.
 */
const demo = import.meta.env.MODE === 'demo';
const PreviewApp =
  import.meta.env.DEV || demo ? lazy(() => import('./preview/PreviewApp.tsx')) : null;

/**
 * The first segment of the address picks the app: a funder's slug opens that
 * funder's portal, with the router under `/<slug>`; anything else is one of
 * the few pages outside a funder. A page load keeps one slug.
 */
export function App() {
  if (PreviewApp !== null && (demo || window.location.pathname.startsWith('/dev/preview'))) {
    return (
      <Suspense fallback={null}>
        <PreviewApp />
      </Suspense>
    );
  }
  const slug = tenantSlugOf(window.location.pathname);
  if (slug === null) {
    return (
      <Router
        routes={topLevelRoutes}
        layout={TopLayout}
        errorPage={pageLoadErrorPage}
        titleSuffix={productName}
      />
    );
  }
  if (isUnsubscribePath(window.location.pathname, slug)) return <UnsubscribeApp slug={slug} />;
  return (
    <TenantProvider value={slug}>
      <FunderProvider>
        <FunderRouter slug={slug} />
      </FunderProvider>
    </TenantProvider>
  );
}
