// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import { insightPath } from './paths.ts';

export type Section = 'reports' | 'dashboards' | 'publication' | 'disclosure' | 'contracts';

const links: readonly { section: Section; label: string; to: string }[] = [
  { section: 'reports', label: 'Reports', to: insightPath('reports') },
  { section: 'dashboards', label: 'Dashboards', to: insightPath('dashboards') },
  { section: 'publication', label: 'Publication runs', to: insightPath('publication') },
  { section: 'disclosure', label: 'Disclosure rule', to: insightPath('disclosure') },
  { section: 'contracts', label: 'Data contracts', to: insightPath('contracts') },
];

/** The sections this member may open, by name and as links. */
export function useSections() {
  const allowed: Record<Section, boolean> = {
    reports: useCan('insight.reports.read'),
    dashboards: useCan('insight.reports.read'),
    publication: useCan('insight.publications.manage'),
    disclosure: useCan('insight.disclosure_rules.manage'),
    contracts: useCan('insight.reports.read'),
  };
  return { allowed, shown: links.filter(({ section }) => allowed[section]) };
}

/**
 * The way between Reporting's own pages, under the title of each. An open
 * dashboard has it too, as Reporting opens on one.
 */
export function InsightSections({ current }: { current: Section }) {
  const { shown } = useSections();
  return <SectionTabs label="Reporting" sections={shown} current={insightPath(current)} />;
}
