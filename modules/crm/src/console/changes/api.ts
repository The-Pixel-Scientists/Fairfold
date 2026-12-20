// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The calls behind organisation change requests (#197), and how they read.

import { call } from '@pixel-scientists/domain/api';
import {
  approveChangeRequest,
  countryChoices,
  declineChangeRequest,
  getChangeRequest,
  listChangeRequests,
} from '@pixel-scientists/party/contracts';
import type {
  ChangeRequestQuery,
  ChangeRequestState,
  OrganisationDetails,
} from '@pixel-scientists/party/contracts';
import type { TagTone } from '@pixel-scientists/ui';

import { fieldValueWords } from '../words.ts';

export const CHANGES_PATH = '/crm/change-requests';
export const changePath = (requestId: string) => `${CHANGES_PATH}/${requestId}`;

export const stateTones: Record<ChangeRequestState, TagTone> = {
  pending: 'warning',
  approved: 'success',
  declined: 'danger',
  withdrawn: 'neutral',
};

export const loadChanges = (query: ChangeRequestQuery) => call(listChangeRequests, { query });
export const loadChange = (requestId: string) => call(getChangeRequest, { params: { requestId } });
export const approve = (requestId: string) => call(approveChangeRequest, { params: { requestId } });
export const decline = (requestId: string, reason: string) =>
  call(declineChangeRequest, { params: { requestId }, body: { reason } });

const countryName = (code: string) =>
  countryChoices(code).find((country) => country.code === code)?.name ?? code;

/** Each field of an organisation's details as it reads, by value history field id. */
export function fieldValues(details: OrganisationDetails): Record<string, string> {
  const address = details.registeredAddress;
  return {
    'organisation.name': details.name,
    'organisation.legal_form': fieldValueWords('organisation.legal_form', details.legalForm),
    'organisation.address_line1': address.line1,
    'organisation.address_line2': address.line2 ?? '',
    'organisation.address_town': address.town,
    'organisation.address_postcode': address.postcode,
    'organisation.address_country_code': countryName(address.countryCode),
    'organisation.website': details.website ?? '',
  };
}
