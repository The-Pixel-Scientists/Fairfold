// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  assignedViews,
  FollowUpState,
  PlaceState,
  responseViews,
  ResponseRoute,
} from '../../contracts/index.ts';
import { fromUkInput } from '../format.ts';

/** What a list of responses is narrowed by. Empty text means no filter. Held in memory, never in an address. */
export interface Filters {
  view: (typeof responseViews)[number];
  route: '' | ResponseRoute;
  versionId: string;
  /** A day in the organisation's time zone, `2027-02-02`. */
  from: string;
  to: string;
  place: '' | PlaceState;
  followUp: '' | FollowUpState;
  /** Mine, or nobody's. */
  assigned: '' | (typeof assignedViews)[number];
}

export const noFilters: Filters = {
  view: 'received',
  route: '',
  versionId: '',
  from: '',
  to: '',
  place: '',
  followUp: '',
  assigned: '',
};

/** What a panel that counts responses reads, as the one key useLoad() takes. */
export interface Counted {
  formId: string;
  filters: Filters;
  zone: string;
}

export const readKey = (key: string) => JSON.parse(key) as Counted;

/** The filters every count, download and list takes: days become moments in the time zone given, sent as UTC; a day that is not one is dropped. */
export function queryOf({ route, versionId, from, to }: Filters, zone?: string) {
  const submittedFrom = from === '' ? null : fromUkInput(`${from}T00:00`, zone);
  const submittedTo = to === '' ? null : fromUkInput(`${to}T23:59:59`, zone);
  return {
    ...(route === '' ? {} : { route }),
    ...(versionId === '' ? {} : { formVersionId: versionId }),
    ...(submittedFrom === null ? {} : { submittedFrom }),
    ...(submittedTo === null ? {} : { submittedTo }),
  };
}
