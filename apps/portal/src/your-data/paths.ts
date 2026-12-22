// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The pages about the data a funder holds on someone (#398, ADR 0070),
// inside the funder's address. The emails about a request link to
// yourDataRequestPath, so that address never changes.

export const YOUR_DATA_PATH = '/your-data';
export const YOUR_DATA_REQUEST_PATH = '/your-data/:requestId';

export const yourDataRequestPath = (requestId: string) => `${YOUR_DATA_PATH}/${requestId}`;
