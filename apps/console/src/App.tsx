// SPDX-License-Identifier: AGPL-3.0-or-later

import { assureConsoleRoutes } from '@pixel-scientists/assure/console';
import { casesConsoleRoutes } from '@pixel-scientists/cases/console';
import { connectConsoleRoutes } from '@pixel-scientists/connect/console';
import { crmConsoleRoutes } from '@pixel-scientists/crm/console';
import { dcaConsoleRoutes } from '@pixel-scientists/dca/console';
import { emailChangeLinkPath } from '@pixel-scientists/domain/auth';
import { engageConsoleRoutes } from '@pixel-scientists/engage/console';
import { fieldConsoleRoutes, fieldPhoneRoute } from '@pixel-scientists/field/console';
import { financeConsoleRoutes } from '@pixel-scientists/finance/console';
import { formsRoutes } from '@pixel-scientists/forms/console';
import { fundsConsoleRoutes } from '@pixel-scientists/funds/console';
import { fundraisingConsoleRoutes } from '@pixel-scientists/fundraising/console';
import { governanceConsoleRoutes } from '@pixel-scientists/governance/console';
import { grantsRoutes } from '@pixel-scientists/grants/console';
import { impactConsoleRoutes } from '@pixel-scientists/impact/console';
import { membershipConsoleRoutes } from '@pixel-scientists/membership/console';
import { peopleConsoleRoutes } from '@pixel-scientists/people/console';
import { volunteersConsoleRoutes } from '@pixel-scientists/volunteers/console';
import {
  AppShell,
  DateEntryProvider,
  NotFoundPage,
  Router,
  SessionProvider,
  useLocation,
} from '@pixel-scientists/ui';
import type { PageDefinition, RouteDefinition } from '@pixel-scientists/ui';
import { Suspense, lazy } from 'react';
import type { ReactNode } from 'react';

import { endSession, loadSession } from './api.ts';
import { PREFERENCES_PATH } from './account/preferences/paths.ts';
import { ACCOUNT_SECURITY_PATH } from './account/security/paths.ts';
import CheckEmailPage from './auth/CheckEmailPage.tsx';
import CompleteSignUpPage from './auth/CompleteSignUpPage.tsx';
import EnterCodePage from './auth/EnterCodePage.tsx';
import ForgotPasswordPage from './auth/ForgotPasswordPage.tsx';
import ForgotPasswordSentPage from './auth/ForgotPasswordSentPage.tsx';
import ResetPasswordPage from './auth/ResetPasswordPage.tsx';
import { Screen } from './auth/Screen.tsx';
import SetUpAuthenticatorPage from './auth/SetUpAuthenticatorPage.tsx';
import SignedOutPage from './auth/SignedOutPage.tsx';
import SignInPage from './auth/SignInPage.tsx';
import { SSO_CONFIRMED_PATH, SSO_FAILED_PATH, SSO_SIGNING_IN_PATH } from './auth/sign-in/paths.ts';
import {
  SsoConfirmedPage,
  SsoFailedPage,
  SsoSigningInPage,
} from './auth/sign-in/SsoLandingPages.tsx';
import SignUpPage from './auth/SignUpPage.tsx';
import NoFunderPage from './pages/NoFunderPage.tsx';
import { APPROVALS_PATH } from './platform/approvals/paths.ts';
import { MY_TASKS_PATH } from './platform/tasks/paths.ts';
import { AUDIT_LOG_PATH } from './platform/audit-log/paths.ts';
import { DATA_PATH } from './platform/data/paths.ts';
import { IMPORTS_PATH } from './platform/imports/paths.ts';
import { QUESTION_BANK_PATH } from './platform/questions/paths.ts';
import { RETENTION_PATH } from './platform/retention/paths.ts';
import { SSO_PATH } from './platform/sso/paths.ts';
import { SUBJECT_ACCESS_PATH } from './platform/subject-access/paths.ts';
import { TenantLook } from './platform/settings/look.tsx';
import {
  EMERGENCY_ACCESS_PATH,
  INVITATION_PATH,
  ROLES_PATH,
  TEAM_PATH,
  TEAMS_PATH,
} from './platform/team/paths.ts';
import { productName, titleSuffix } from './product.ts';
import { memberRoutes } from './shell/memberRoutes.tsx';
import { SEARCH_PATH } from './shell/search/paths.ts';
import { SearchTermProvider } from './shell/search/SearchTerm.tsx';
import { withProjectExtensions } from './activities/extensions.tsx';
import { withCaseExtensions } from './cases/extensions.tsx';
import { withCrmExtensions } from './crm/extensions.tsx';
import { withFormsExtensions } from './forms/extensions.tsx';
import { withGrantExtensions } from './grants/extensions.tsx';
import { passportConsoleRoutes } from '@pixel-scientists/passport/console';
import { atlasConsoleRoutes } from '@pixel-scientists/atlas/console';
import { finderConsoleRoutes } from '@pixel-scientists/finder/console';
import { moduleRoutes, toolRoutes } from './shell/moduleRoutes.tsx';
import { TenantProvider, tenantSlugOf } from './tenant.ts';

/**
 * Pages outside any funder's address. The first segment of each path must be
 * in `reservedSlugs`, or a funder could take the slug and shadow the page.
 */
export const topLevelRoutes: readonly RouteDefinition[] = [
  {
    path: '/',
    title: "Use your organisation's link",
    // In the main bundle: a demo's visitors start here, and a page asked for later costs them a wait.
    component: NoFunderPage,
  },
  // The component gallery is for development builds only. The production build drops it.
  ...(import.meta.env.DEV
    ? [
        {
          path: '/dev/components',
          title: 'Component gallery',
          load: () => import('./pages/ComponentGalleryPage.tsx'),
        },
      ]
    : []),
];

/** Pages under `/<slug>/`, which the router sees without the slug. */
export const tenantRoutes: readonly RouteDefinition[] = [
  ...memberRoutes([
    { path: '/', title: 'Home', load: () => import('./home/HomePage.tsx') },
    { path: SEARCH_PATH, title: 'Search', load: () => import('./shell/search/SearchPage.tsx') },
    ...withGrantExtensions(grantsRoutes),
    ...toolRoutes('crm', withCrmExtensions(crmConsoleRoutes)),
    ...assureConsoleRoutes,
    ...toolRoutes('forms', withFormsExtensions(formsRoutes)),
    ...impactConsoleRoutes,
    ...toolRoutes('finance', financeConsoleRoutes),
    ...toolRoutes('governance', governanceConsoleRoutes),
    ...toolRoutes('engage', engageConsoleRoutes),
    ...toolRoutes('connect', connectConsoleRoutes),
    ...toolRoutes('funds', fundsConsoleRoutes),
    ...toolRoutes('volunteers', volunteersConsoleRoutes),
    ...toolRoutes('field', fieldConsoleRoutes),
    ...toolRoutes('passport', passportConsoleRoutes),
    ...toolRoutes('people', peopleConsoleRoutes),
    ...toolRoutes('membership', membershipConsoleRoutes),
    ...toolRoutes('cases', withCaseExtensions(casesConsoleRoutes)),
    ...toolRoutes('atlas', atlasConsoleRoutes),
    ...toolRoutes('finder', finderConsoleRoutes),
    ...toolRoutes('fundraising', fundraisingConsoleRoutes),
    ...toolRoutes('dca', withProjectExtensions(dcaConsoleRoutes)),
    {
      path: ACCOUNT_SECURITY_PATH,
      title: 'Account security',
      load: () => import('./account/security/SecurityPage.tsx'),
    },
    {
      path: PREFERENCES_PATH,
      title: 'Your preferences',
      load: () => import('./account/preferences/PreferencesPage.tsx'),
    },
    {
      path: MY_TASKS_PATH,
      title: 'My tasks',
      load: () => import('./platform/tasks/MyTasksPage.tsx'),
    },
    {
      path: APPROVALS_PATH,
      title: 'Approvals',
      load: () => import('./platform/approvals/InboxPage.tsx'),
    },
    {
      path: `${APPROVALS_PATH}/:requestId`,
      title: 'Approval request',
      load: () => import('./platform/approvals/RequestPage.tsx'),
    },
    {
      path: AUDIT_LOG_PATH,
      title: 'Audit log',
      load: () => import('./platform/audit-log/AuditLogPage.tsx'),
    },
    ...moduleRoutes,
    {
      path: QUESTION_BANK_PATH,
      title: 'Question bank',
      load: () => import('./platform/questions/QuestionBankPage.tsx'),
    },
    {
      path: `${QUESTION_BANK_PATH}/:questionId`,
      title: 'Question bank',
      named: true,
      load: () => import('./platform/questions/QuestionPage.tsx'),
    },
    {
      path: SSO_PATH,
      title: 'Single sign-on',
      load: () => import('./platform/sso/SsoPage.tsx'),
    },
    {
      path: RETENTION_PATH,
      title: 'Data retention',
      load: () => import('./platform/retention/RetentionPage.tsx'),
    },
    {
      path: SUBJECT_ACCESS_PATH,
      title: 'Subject access and erasure',
      load: () => import('./platform/subject-access/FindPage.tsx'),
    },
    {
      path: `${SUBJECT_ACCESS_PATH}/people/:partyId`,
      title: 'Subject access and erasure',
      load: () => import('./platform/subject-access/PersonPage.tsx'),
    },
    {
      path: `${SUBJECT_ACCESS_PATH}/people/:partyId/erasure`,
      title: 'Erase personal data',
      load: () => import('./platform/subject-access/ErasurePage.tsx'),
    },
    {
      path: `${SUBJECT_ACCESS_PATH}/exports/:requestId`,
      title: 'Subject access export',
      load: () => import('./platform/subject-access/ExportPage.tsx'),
    },
    {
      path: `${SUBJECT_ACCESS_PATH}/erasures/:requestId`,
      title: 'Erasure',
      load: () => import('./platform/subject-access/ErasureStatusPage.tsx'),
    },
    { path: DATA_PATH, title: 'Data', load: () => import('./platform/data/DataPage.tsx') },
    {
      path: IMPORTS_PATH,
      title: 'Bring data in',
      load: () => import('./platform/imports/ImportsPage.tsx'),
    },
    { path: TEAM_PATH, title: 'Team', load: () => import('./platform/team/TeamPage.tsx') },
    { path: ROLES_PATH, title: 'Roles', load: () => import('./platform/team/RolesPage.tsx') },
    { path: TEAMS_PATH, title: 'Teams', load: () => import('./platform/team/TeamsPage.tsx') },
    {
      path: `${TEAMS_PATH}/:teamId`,
      title: 'Team',
      named: true,
      load: () => import('./platform/team/TeamDetailPage.tsx'),
    },
    {
      path: EMERGENCY_ACCESS_PATH,
      title: 'Emergency access',
      load: () => import('./platform/team/EmergencyAccessPage.tsx'),
    },
    {
      path: `${EMERGENCY_ACCESS_PATH}/:grantId`,
      title: 'Check emergency access',
      load: () => import('./platform/team/EmergencyReviewPage.tsx'),
    },
  ]),
  // Outside the member screen: it works without a signal, and so without a session (ADR 0080).
  fieldPhoneRoute,
  // Outside the member screen: the person has an account but no membership until they accept.
  {
    path: INVITATION_PATH,
    title: 'Accept your invitation',
    load: () => import('./platform/team/InvitationPage.tsx'),
  },
  {
    path: emailChangeLinkPath,
    title: 'Confirm your new email address',
    load: () => import('./account/security/EmailChangePage.tsx'),
  },
  {
    path: '/settings',
    title: 'General settings',
    load: () => import('./platform/settings/GeneralPage.tsx'),
  },
  {
    path: '/settings/look',
    title: 'Look and logo',
    load: () => import('./platform/settings/LookPage.tsx'),
  },
  {
    path: '/settings/wording',
    title: 'Wording',
    load: () => import('./platform/settings/WordingPage.tsx'),
  },
  {
    path: '/settings/menu',
    title: 'Menu settings',
    load: () => import('./platform/settings/MenuPage.tsx'),
  },
  {
    path: '/settings/fields',
    title: 'Your own fields',
    load: () => import('./platform/settings/FieldsPage.tsx'),
  },
  {
    path: '/settings/purposes',
    title: 'Contact purposes',
    load: () => import('./platform/settings/PurposesPage.tsx'),
  },
  {
    path: '/settings/modules',
    title: 'Modules',
    load: () => import('./platform/settings/ModulesPage.tsx'),
  },
  {
    path: '/settings/websites',
    title: 'Websites',
    load: () => import('./platform/settings/WebsitesPage.tsx'),
  },
  {
    path: '/settings/currencies',
    title: 'Currencies',
    load: () => import('./platform/settings/CurrenciesPage.tsx'),
  },
  {
    path: '/settings/approvals',
    title: 'Approvals',
    load: () => import('./platform/settings/ApprovalsPage.tsx'),
  },
  { path: '/sign-in', title: 'Sign in', component: SignInPage },
  { path: SSO_SIGNING_IN_PATH, title: 'Signing you in', component: SsoSigningInPage },
  { path: SSO_FAILED_PATH, title: 'Single sign-on did not work', component: SsoFailedPage },
  { path: SSO_CONFIRMED_PATH, title: 'Taking you back', component: SsoConfirmedPage },
  { path: '/sign-up', title: 'Create your account', component: SignUpPage },
  { path: '/sign-up/check-email', title: 'Check your email', component: CheckEmailPage },
  { path: '/sign-up/complete', title: 'Set your password', component: CompleteSignUpPage },
  { path: '/forgot-password', title: 'Reset your password', component: ForgotPasswordPage },
  {
    path: '/forgot-password/sent',
    title: 'Check your email',
    component: ForgotPasswordSentPage,
  },
  { path: '/reset-password', title: 'Choose a new password', component: ResetPasswordPage },
  { path: '/signed-out', title: 'You have signed out', component: SignedOutPage },
  {
    path: '/set-up-authenticator',
    title: 'Set up your authenticator app',
    component: SetUpAuthenticatorPage,
  },
  { path: '/enter-code', title: 'Enter your code', component: EnterCodePage },
];

/**
 * Design previews of screens not built yet: under /dev/preview in development,
 * and the whole app in a demo build (`vite build --mode demo`), which the
 * product site hosts. The production build drops them.
 */
const demo = import.meta.env.MODE === 'demo';
const PreviewApp =
  import.meta.env.DEV || demo ? lazy(() => import('./preview/PreviewApp.tsx')) : null;

function TenantNotFound() {
  return (
    <Screen kind="member">
      <NotFoundPage />
    </Screen>
  );
}

const tenantNotFound: PageDefinition = { title: 'Page not found', component: TenantNotFound };

function TopLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell productName={productName} areaName="Staff console">
      {children}
    </AppShell>
  );
}

function TenantLayout({ children }: { children: ReactNode }) {
  // The phone page goes on working when the session ends, so it is not interrupted about it.
  const quiet = useLocation().pathname === fieldPhoneRoute.path;
  return (
    <TenantLook>
      <SessionProvider load={loadSession} signOut={endSession} quiet={quiet}>
        {/* Staff pick every date the same way. An applicant's form keeps its three boxes. */}
        <DateEntryProvider entry="picker">
          <SearchTermProvider>{children}</SearchTermProvider>
        </DateEntryProvider>
      </SessionProvider>
    </TenantLook>
  );
}

/**
 * The first segment of the address picks the app: a funder's slug opens that
 * funder's console, with the router under `/<slug>`; anything else is one of
 * the few pages outside a funder. A page load keeps one slug, and switching
 * funder opens the new address afresh.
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
    return <Router routes={topLevelRoutes} layout={TopLayout} titleSuffix={titleSuffix} />;
  }
  return (
    <TenantProvider value={slug}>
      <Router
        routes={tenantRoutes}
        notFound={tenantNotFound}
        basePath={`/${slug}`}
        layout={TenantLayout}
        titleSuffix={titleSuffix}
      />
    </TenantProvider>
  );
}
