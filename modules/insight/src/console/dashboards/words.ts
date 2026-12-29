// SPDX-License-Identifier: AGPL-3.0-or-later

import type { DashboardChart, DashboardSharing } from '../../contracts/index.ts';

export const sharingLabels: Record<DashboardSharing, string> = {
  owner: 'Only me',
  team: 'A team I am in',
  everyone: 'Everyone who reads reports',
};

export const chartLabels: Record<DashboardChart, string> = {
  figure: 'Headline figure',
  bar: 'Chart',
  heat: 'Heat map',
  table: 'Table',
};

/** Who sees a dashboard, as its list and page say it. */
export function sharedWith(
  dashboard: { sharedWith: DashboardSharing; teamName: string | null },
  mine: boolean,
): string {
  if (dashboard.sharedWith === 'everyone') return 'Everyone who reads reports';
  if (dashboard.sharedWith === 'team') return `The ${dashboard.teamName ?? 'chosen'} team`;
  return mine ? 'Only you' : 'Only the person who made it';
}
