// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import { viewPath } from './paths.ts';
import type { View } from './paths.ts';

const sections = [
  { view: 'overview', label: 'Overview', permission: 'privacy.overview.read' },
  { view: 'requests', label: 'Requests', permission: 'privacy.requests.manage' },
  { view: 'holds', label: 'Legal holds', permission: 'privacy.holds.manage' },
  { view: 'breaches', label: 'Breaches', permission: 'privacy.breaches.manage' },
  { view: 'dpias', label: 'DPIAs', permission: 'privacy.dpias.manage' },
  { view: 'processing', label: 'Records of processing', permission: 'privacy.processing.manage' },
  { view: 'settings', label: 'Settings', permission: 'privacy.requests.manage' },
] as const satisfies readonly { view: View; label: string; permission: string }[];

export type Section = (typeof sections)[number]['view'];

/** The sections this member may open, the first of them the one the tool opens on. */
export function useSections() {
  const can = {
    'privacy.overview.read': useCan('privacy.overview.read'),
    'privacy.requests.manage': useCan('privacy.requests.manage'),
    'privacy.holds.manage': useCan('privacy.holds.manage'),
    'privacy.breaches.manage': useCan('privacy.breaches.manage'),
    'privacy.dpias.manage': useCan('privacy.dpias.manage'),
    'privacy.processing.manage': useCan('privacy.processing.manage'),
  };
  return sections.filter(({ permission }) => can[permission]);
}

/** The way between the tool's own pages, under the title of each. */
export function PrivacySections({ current }: { current: Section }) {
  return (
    <SectionTabs
      label="Privacy"
      sections={useSections().map(({ view, label }) => ({ to: viewPath(view), label }))}
      current={viewPath(current)}
    />
  );
}
