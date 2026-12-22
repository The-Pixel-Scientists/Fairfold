// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the finder schema (migrations 0558 and
// 0559): the trigger functions, which run with their caller's rights.

import type { SchemaCatalogue } from './index.ts';

export const finder: SchemaCatalogue = {
  executableBy: [
    ['finder.keep_sent_bid()', ['app_api']],
    ['finder.keep_sent_part()', ['app_api']],
    ['finder.link_file()', ['app_api']],
  ],
};
