// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the Bid Manager pages, inside the workspace's address.

import { apiBasePath } from '@pixel-scientists/domain/api';

import { downloadBidFile } from '../contracts/index.ts';

export const FINDER_PATH = '/bid-manager';
export const BIDS_PATH = '/bid-manager/bids';
export const NEW_BID_PATH = '/bid-manager/bids/new';
export const BOARD_PATH = '/bid-manager/board';
export const FUNDERS_PATH = '/bid-manager/funders';
export const SUGGESTIONS_PATH = '/bid-manager/find-funders';
export const FUNDS_PATH = '/bid-manager/funds';
export const ANSWERS_PATH = '/bid-manager/answers';
export const FIGURES_PATH = '/bid-manager/figures';
export const SETTINGS_PATH = '/bid-manager/settings';

export const bidPath = (bidId: string) => `${BIDS_PATH}/${bidId}`;
export const editBidPath = (bidId: string) => `${BIDS_PATH}/${bidId}/edit`;
export const funderPath = (funderId: string) => `${FUNDERS_PATH}/${funderId}`;
export const fundPath = (fundId: string) => `${FUNDS_PATH}/${fundId}`;
export const answerPath = (answerId: string) => `${ANSWERS_PATH}/${answerId}`;

/** An address with a page's choices in it, leaving out the ones nobody made. */
export function withChoices(path: string, choices: Readonly<Record<string, string | undefined>>) {
  const search = new URLSearchParams(
    Object.entries(choices).flatMap(([name, value]) =>
      value === undefined || value === '' ? [] : [[name, value]],
    ),
  ).toString();
  return search === '' ? path : `${path}?${search}`;
}

/** Where a bid's file downloads from, made from ids alone. */
export const bidFileHref = (bidId: string, fileId: string) =>
  `${apiBasePath}${downloadBidFile.path
    .replace(':bidId', encodeURIComponent(bidId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

/** The same funder on the Funding Map, for whoever may read it. */
export const openFunderPath = (openFunderId: string) => `/funding-map/funders/${openFunderId}`;

/** The same funder's record in CRM, for whoever may read it. */
export const crmOrganisationPath = (organisationId: string) =>
  `/crm/organisations/${organisationId}`;
