// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables an ask to change a grant uses (migrations 0381 and 0492).

import type { DB } from '@pixel-scientists/db/generated/grants';

import type { Tx } from '../programme/tables.ts';

type Tables = Pick<
  DB,
  | 'grants.application'
  | 'grants.application_message'
  | 'grants.change_setting'
  | 'grants.message_email'
  | 'grants.progress_report'
  | 'grants.round'
  | 'grants.variation'
  | 'grants.variation_request'
> & {
  'grants.programme': { id: string; title: string };
  'app.approval_request': { id: string; status: string };
  'app.message': { id: string; thread_id: string; side: string; created_at: Date };
  'app.tenant': { id: string; timezone: string };
};

export const requestDb = (tx: Tx) => tx.$extendTables<Tables>();
