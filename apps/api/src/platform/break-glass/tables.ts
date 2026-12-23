// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables behind emergency access (migrations 0099 and 0431), as the
// API's and the worker's roles may reach them.

import type { BreakGlassOutcome, BreakGlassReason } from '@pixel-scientists/domain/platform/team';
import type { RestrictableRecord } from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../../database.ts';

type Generated<T> = { __select__: T; __insert__: T | undefined; __update__: T };

export const alertKinds = [
  'opened',
  'opened_often',
  'not_justified',
  'not_reviewed',
  'nobody_reaches',
  'handed_on',
  'copy_wanted',
] as const;

export type AlertKind = (typeof alertKinds)[number];

export type AlertStatus = 'pending' | 'sent' | 'skipped' | 'failed';

export type BreakGlassTables = {
  'app.break_glass': {
    id: string;
    membership_id: string;
    record_type: RestrictableRecord;
    record_id: string;
    reason_code: BreakGlassReason;
    reason_text_ciphertext: Buffer;
    granted_at: Date;
    expires_at: Date;
  };
  'app.break_glass_review': {
    tenant_id: string;
    id: Generated<string>;
    break_glass_id: string;
    reviewer_membership_id: string;
    outcome: BreakGlassOutcome;
    reviewed_at: Generated<Date>;
  };
  'app.access_alert': {
    tenant_id: string;
    id: Generated<string>;
    kind: AlertKind;
    break_glass_id: Generated<string | null>;
    record_type: Generated<RestrictableRecord | null>;
    record_id: Generated<string | null>;
    recipient_membership_id: string;
    status: Generated<AlertStatus>;
    created_at: Generated<Date>;
  };
  'app.membership': { id: string; roles: string[]; status: string };
};

export const accessTables = (tx: TenantTransaction) => tx.$extendTables<BreakGlassTables>();
