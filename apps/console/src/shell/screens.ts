// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tools that keep several screens at one path and name the one to show in
// the search string (`/insight?view=dashboard&id=...`). The router needs each
// screen's title before the tool's own code has loaded, so they are here.

import type { SwitchableModuleId } from '@pixel-scientists/domain/platform';
import type { RouteScreen } from '@pixel-scientists/ui';

type Screens = Readonly<Record<string, Pick<RouteScreen, 'title' | 'named'>>>;
type ScreenOf = (search: Readonly<Record<string, string | string[]>>) => RouteScreen | null;

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

/** A view this list does not have keeps the tool's own title. */
const byView =
  (views: Screens): ScreenOf =>
  (search) => {
    const view = one(search.view);
    const found = Object.hasOwn(views, view) ? views[view] : undefined;
    return found === undefined
      ? null
      : { ...found, key: [view, one(search.id), one(search.module)].join(':') };
  };

export const screens: Partial<Record<SwitchableModuleId, ScreenOf>> = {
  insight: byView({
    reports: { title: 'Reports' },
    report: { title: 'Report', named: true },
    'report-new': { title: 'Create report' },
    'report-edit': { title: 'Edit report' },
    dashboards: { title: 'Dashboards' },
    dashboard: { title: 'Dashboard', named: true },
    'dashboard-new': { title: 'Create dashboard' },
    'dashboard-edit': { title: 'Change dashboard' },
    'ready-made': { title: 'Ready-made dashboard', named: true },
    publication: { title: 'Publication runs' },
    'publication-new': { title: 'Prepare a run' },
    'publication-run': { title: 'Publication run', named: true },
    disclosure: { title: 'Disclosure rule' },
    contracts: { title: 'Data contracts' },
    contract: { title: 'Data contract', named: true },
  }),
  // A request, a breach, a legal hold and a person's consent are not named: whose they are stays out of the browser's history.
  privacy: byView({
    overview: { title: 'Data protection overview' },
    requests: { title: 'Data protection requests' },
    request: { title: 'Data protection request' },
    consent: { title: 'Consent history' },
    breaches: { title: 'Personal data breaches' },
    breach: { title: 'Breach' },
    dpias: { title: 'Data protection impact assessments' },
    dpia: { title: 'Data protection impact assessment' },
    processing: { title: 'Records of processing' },
    holds: { title: 'Legal holds' },
    hold: { title: 'Legal hold' },
    settings: { title: 'Data protection settings' },
  }),
};
