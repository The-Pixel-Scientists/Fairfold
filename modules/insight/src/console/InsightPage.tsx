// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  EmptyState,
  Link,
  LoadingState,
  useCan,
  useLoad,
  useLocation,
  useNavigate,
  useSearch,
} from '@pixel-scientists/ui';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { loadDashboards } from './api.ts';

import ContractPage from './data-contracts/ContractPage.tsx';
import ContractsPage from './data-contracts/ContractsPage.tsx';
import DashboardFormPage from './dashboards/DashboardFormPage.tsx';
import DashboardListPage from './dashboards/DashboardListPage.tsx';
import DashboardPage from './dashboards/DashboardPage.tsx';
import DisclosurePage from './disclosure/DisclosurePage.tsx';
import { addressSchema, insightPath } from './paths.ts';
import type { View } from './paths.ts';
import PrepareRunPage from './publication/PrepareRunPage.tsx';
import RunListPage from './publication/RunListPage.tsx';
import RunPage from './publication/RunPage.tsx';
import ReportFormPage from './reports/ReportFormPage.tsx';
import ReportListPage from './reports/ReportListPage.tsx';
import ReportPage from './reports/ReportPage.tsx';

type Section = 'reports' | 'dashboards' | 'publication' | 'disclosure' | 'contracts';

const sections: Record<View, Section> = {
  reports: 'reports',
  report: 'reports',
  'report-new': 'reports',
  'report-edit': 'reports',
  dashboards: 'dashboards',
  dashboard: 'dashboards',
  'dashboard-new': 'dashboards',
  'dashboard-edit': 'dashboards',
  publication: 'publication',
  'publication-new': 'publication',
  'publication-run': 'publication',
  disclosure: 'disclosure',
  contracts: 'contracts',
  contract: 'contracts',
};

/** The screen each section opens on. */
const landings: Record<Section, View> = {
  reports: 'reports',
  dashboards: 'dashboards',
  publication: 'publication',
  disclosure: 'disclosure',
  contracts: 'contracts',
};

const links: readonly { section: Section; label: string; to: string }[] = [
  { section: 'reports', label: 'Reports', to: insightPath('reports') },
  { section: 'dashboards', label: 'Dashboards', to: insightPath('dashboards') },
  { section: 'publication', label: 'Publication runs', to: insightPath('publication') },
  { section: 'disclosure', label: 'Disclosure rule', to: insightPath('disclosure') },
  { section: 'contracts', label: 'Data contracts', to: insightPath('contracts') },
];

function Screen({ view, id, module }: { view: View; id?: string; module?: string }): ReactNode {
  switch (view) {
    case 'reports':
      return <ReportListPage />;
    case 'report':
      return id === undefined ? <ReportListPage /> : <ReportPage reportId={id} />;
    case 'report-new':
      return <ReportFormPage />;
    case 'report-edit':
      return id === undefined ? <ReportListPage /> : <ReportFormPage reportId={id} />;
    case 'dashboards':
      return <DashboardListPage />;
    case 'dashboard':
      return id === undefined ? <DashboardListPage /> : <DashboardPage dashboardId={id} />;
    case 'dashboard-new':
      return <DashboardFormPage />;
    case 'dashboard-edit':
      return id === undefined ? <DashboardListPage /> : <DashboardFormPage dashboardId={id} />;
    case 'publication':
      return <RunListPage />;
    case 'publication-new':
      return <PrepareRunPage />;
    case 'publication-run':
      return id === undefined ? <RunListPage /> : <RunPage runId={id} />;
    case 'disclosure':
      return <DisclosurePage />;
    case 'contracts':
      return <ContractsPage />;
    case 'contract':
      return module === undefined ? <ContractsPage /> : <ContractPage module={module} />;
  }
}

/**
 * Where the menu link opens Reporting (#243): the dashboard shared with
 * everyone that was changed last, or the list of reports where there is none.
 * It goes there in place, so Back leaves Reporting.
 */
function Opening() {
  const { state } = useLoad(loadDashboards);
  const navigate = useNavigate();
  const went = useRef(false);
  useEffect(() => {
    if (went.current || state.status === 'loading') return;
    went.current = true;
    const shared =
      state.status === 'ready'
        ? state.value.dashboards
            .filter((dashboard) => dashboard.sharedWith === 'everyone' && dashboard.tiles > 0)
            .toSorted((a, b) =>
              a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0,
            )[0]
        : undefined;
    navigate(
      shared === undefined ? insightPath('reports') : insightPath('dashboard', { id: shared.id }),
      { replace: true },
    );
  }, [navigate, state]);
  return <LoadingState label="Opening Reporting" />;
}

/** Insight's screens. The server decides who may do what; this hides what a member lacks. */
export default function InsightPage() {
  const bare = useLocation().search === '';
  const address = useSearch(addressSchema);
  const { view, id, module } = address.success ? address.data : { view: 'reports' as const };
  const allowed: Record<Section, boolean> = {
    reports: useCan('insight.reports.read'),
    dashboards: useCan('insight.reports.read'),
    publication: useCan('insight.publications.manage'),
    disclosure: useCan('insight.disclosure_rules.manage'),
    contracts: useCan('insight.reports.read'),
  };
  const shown = links.filter(({ section }) => allowed[section]);
  if (shown.length === 0) {
    return (
      <EmptyState title="You cannot open insight">
        <AccessAdvice>
          Ask an administrator at your funder to give you a role that can read reports.
        </AccessAdvice>
      </EmptyState>
    );
  }
  // The menu opens the reports. A member who cannot read them starts on the
  // first screen they can open, instead of a page that turns them away.
  const first = shown[0]?.section;
  const opened: View =
    view === 'reports' && !allowed.reports && first !== undefined ? landings[first] : view;
  const section = sections[opened];
  if (bare && allowed.reports) return <Opening />;
  return (
    <div className="flex flex-col gap-stack">
      <nav aria-label="Insight">
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-body">
          {shown.map((link) => (
            <li key={link.section}>
              <Link
                to={link.to}
                aria-current={link.section === section ? 'page' : undefined}
                className="font-medium text-ink underline-offset-4 hover:underline aria-[current=page]:underline"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {allowed[section] ? (
        <Screen
          view={opened}
          {...(id === undefined ? {} : { id })}
          {...(module === undefined ? {} : { module })}
        />
      ) : (
        <EmptyState title="You cannot open this page">
          <AccessAdvice>
            Ask an administrator at your funder to give you a role that can.
          </AccessAdvice>
        </EmptyState>
      )}
    </div>
  );
}
