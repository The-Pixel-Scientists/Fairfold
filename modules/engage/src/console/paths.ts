// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the engage pages, inside the funder's address.

export const ENGAGE_PATH = '/communications';
export const NEW_MAILING_PATH = '/communications/new';

export const mailingPath = (mailingId: string) => `/communications/${mailingId}`;
export const editMailingPath = (mailingId: string) => `/communications/${mailingId}/edit`;
