// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which events only say that somebody looked at something (#420). Opening a
// record is recorded each time, so on a busy day most of the log is views,
// and a reader after what changed can leave them out. An export, a download
// or a sign-in is not a view: something left the service, or somebody came in.

/**
 * An action whose event is a view: `crm.party.viewed`,
 * `assure.lookup.officers_viewed`, `crm.party.found`, `crm.logged_email.listed`
 * or `crm.merge.previewed`. Written so that Postgres reads it the same way.
 */
export const VIEW_ACTION_PATTERN = '[.](([a-z_]+_)?viewed|found|listed|previewed)$';

const viewAction = new RegExp(VIEW_ACTION_PATTERN, 'u');

export const isViewAction = (action: string): boolean => viewAction.test(action);
