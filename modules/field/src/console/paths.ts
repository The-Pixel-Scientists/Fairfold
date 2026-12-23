// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the Field App's pages, inside the organisation's address.

export const FIELD_PATH = '/field';
/** The one page that works without a signal. No other page's address may start with it, or its service worker would take that in too. */
export const PHONE_PATH = '/field/phone';
export const SENDS_PATH = '/field/sent';
export const DEVICES_PATH = '/field/devices';
export const FIELD_SETTINGS_PATH = '/field/settings';

export const sendPath = (submissionId: string) => `${SENDS_PATH}/${submissionId}`;
