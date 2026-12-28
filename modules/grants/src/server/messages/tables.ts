// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables behind an application's conversations (migrations 0052, 0053 and
// 0487). Inserts take `tenant_id` from `app.current_tenant_id()`, the
// transaction's own tenant, never from a value.

import type { DB as AppTables } from '@pixel-scientists/db/generated/app';
import type { DB as GrantsTables } from '@pixel-scientists/db/generated/grants';

import type { Tx } from '../programme/tables.ts';

type Tables = Pick<
  AppTables,
  'app.file' | 'app.message' | 'app.message_thread' | 'app.tenant' | 'app.tenant_module'
> &
  Pick<
    GrantsTables,
    | 'grants.application'
    | 'grants.application_colleague'
    | 'grants.application_message'
    | 'grants.email_template_version'
    | 'grants.message_address'
    | 'grants.message_email'
    | 'grants.message_email_file'
    | 'grants.message_notification'
    | 'grants.programme'
    | 'grants.reply_inbox'
    | 'grants.round'
  >;

export const messageDb = (tx: Tx) => tx.$extendTables<Tables>();
