// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the Funding Map pages, inside the workspace's address.

import type { MapQuery, MapView } from '../contracts/index.ts';

export const ATLAS_PATH = '/funding-map';
export const MAP_PATH = '/funding-map/map';
export const COMPARE_PATH = '/funding-map/places-and-causes';
export const GAPS_PATH = '/funding-map/gaps';
export const FUNDERS_PATH = '/funding-map/funders';
export const GRANTS_PATH = '/funding-map/grants';
export const SOURCES_PATH = '/funding-map/sources';
export const THEMES_PATH = '/funding-map/themes';
export const SETTINGS_PATH = '/funding-map/settings';

export const gapPath = (gapId: string) => `${GAPS_PATH}/${gapId}`;
export const funderPath = (funderId: string) => `${FUNDERS_PATH}/${funderId}`;
/** Who else funds one organisation. */
export const organisationFundingPath = (organisationId: string) =>
  `/funding-map/organisations/${organisationId}`;
/** Its record in CRM, for the number published grants are matched by. */
export const organisationPath = (organisationId: string) => `/crm/organisations/${organisationId}`;
export const grantPath = (grantId: string) => `${GRANTS_PATH}/${grantId}`;

/** An address with a page's choices in it, leaving out the ones nobody made. */
export function withChoices(path: string, choices: MapQuery | MapView): string {
  const search = new URLSearchParams(
    Object.entries(choices).flatMap(([name, value]: [string, string | number | undefined]) =>
      value === undefined ? [] : [[name, String(value)]],
    ),
  ).toString();
  return search === '' ? path : `${path}?${search}`;
}
