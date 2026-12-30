// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables behind an application's conversations (migrations 0052, 0053 and
// 0491). Inserts take `tenant_id` from `app.current_tenant_id()`, the
// transaction's own tenant, never from a value.

import type { DB as GrantsTables } from '@pixel-scientists/db/generated/grants';

import type { Tx } from '../programme/tables.ts';

/** The platform's columns these reads name. */
type PlatformTables = {
  'app.file': { id: string; content_type: string; size_bytes: string; erased_at: Date | null };
  'app.message': {
    id: string;
    thread_id: string;
    side: string;
    body: string;
    author_membership_id: string | null;
    author_person_id: string | null;
    created_at: Date;
  };
  'app.message_thread': {
    id: string;
    subject: string;
    applicant_read_at: Date | null;
    staff_read_at: Date | null;
    created_at: Date;
  };
  'app.tenant': { id: string; name: string; slug: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

type Tables = PlatformTables &
  Pick<
    GrantsTables,
    | 'grants.application'
    | 'grants.application_colleague'
    | 'grants.application_message'
    | 'grants.email_template_version'
    | 'grants.message_address'
    | 'grants.message_email'
    | 'grants.message_email_file'
    | 'grants.message_email_party'
    | 'grants.message_notification'
    | 'grants.programme'
    | 'grants.reply_inbox'
    | 'grants.round'
  >;

export const messageDb = (tx: Tx) => tx.$extendTables<Tables>();
