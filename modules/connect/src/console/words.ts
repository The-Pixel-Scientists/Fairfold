// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words connect's screens use, in one place (docs/CONTENT-STYLE.md).

import { clientPermissions, modules, permissions } from '@pixel-scientists/domain/platform';
import type { ModuleId } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  AgentConnection,
  DeliveryCode,
  DeliveryState,
  DraftState,
  RevokeReason,
  WebhookStatus,
} from '../contracts/index.ts';

/** What a client may read, in the catalogue's own words. */
export const permissionOptions = clientPermissions.map((id) => ({
  value: id,
  label: permissions[id].label,
}));

export const permissionWords = (id: string): string =>
  permissionOptions.find((option) => option.value === id)?.label ?? id;

export const ceilingOptions = [
  {
    value: 'internal',
    label: 'No personal data',
    hint: 'The client is refused anything that carries names, contact details or other personal data.',
  },
  {
    value: 'personal',
    label: 'Personal data',
    hint: 'The client may read personal data where it holds the permission. Special category data never leaves.',
  },
] as const;

export const statusWords: Readonly<Record<WebhookStatus, { label: string; tone: TagTone }>> = {
  active: { label: 'Sending', tone: 'success' },
  needs_secret: { label: 'Needs a signing secret', tone: 'warning' },
  paused: { label: 'Paused', tone: 'neutral' },
  disabled: { label: 'Switched off after failing', tone: 'danger' },
};

/** `grants.decision_released.v1` as "Grants: decision released (version 1)". */
export function eventWords(name: string): string {
  const [module = '', fact = '', version = ''] = name.split('.');
  const words = fact.replaceAll('_', ' ');
  return `${module.charAt(0).toUpperCase()}${module.slice(1)}: ${words} (version ${version.slice(1)})`;
}

const days = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/London',
});

/** A timestamp as "1 April 2026". */
export const formatDay = (time: string): string => {
  const parsed = new Date(time);
  return Number.isNaN(parsed.getTime()) ? time : days.format(parsed);
};

const times = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/London',
});

/** A timestamp as "1 April 2026 at 09:30". */
export const formatTime = (time: string): string => {
  const parsed = new Date(time);
  return Number.isNaN(parsed.getTime()) ? time : times.format(parsed);
};

/** The name of the tool a module is, as the navigation has it. */
export const moduleWords = (id: string): string =>
  id in modules ? modules[id as ModuleId].label : id;

/** Why a connection ended, for the person reading the list. */
export const revokeWords: Readonly<Record<RevokeReason, string>> = {
  by_member: 'Ended by the member',
  by_administrator: 'Ended by an administrator',
  access_lost: 'Ended when the member lost access',
  token_reused: 'Ended because a token was used twice',
  code_reused: 'Ended because a code was used twice',
  client_removed: 'Ended when the agent was removed',
};

/** What state a connection is in now. One that was never used lapses with its refresh token, which only the server knows. */
export function connectionWords(
  connection: AgentConnection,
  now: number = Date.now(),
): { label: string; tone: TagTone; live: boolean } {
  if (connection.revokedAt !== null) {
    const reason = connection.revokeReason;
    return { label: reason === null ? 'Ended' : revokeWords[reason], tone: 'neutral', live: false };
  }
  if (new Date(connection.expiresAt).getTime() <= now) {
    return { label: 'Lapsed', tone: 'neutral', live: false };
  }
  return { label: `Works until ${formatDay(connection.expiresAt)}`, tone: 'success', live: true };
}

export const deliveryStateWords: Readonly<Record<DeliveryState, { label: string; tone: TagTone }>> =
  {
    pending: { label: 'Waiting to send', tone: 'warning' },
    delivered: { label: 'Delivered', tone: 'success' },
    failed: { label: 'Failed', tone: 'danger' },
    skipped: { label: 'Not sent', tone: 'neutral' },
  };

/** Why an attempt did not work, or why a message was not sent. */
export const deliveryCodeWords: Readonly<Record<DeliveryCode, string>> = {
  timeout: 'The receiver took too long to answer',
  connection_failed: 'The receiver could not be reached',
  address_refused: 'The address is not one Fairfold may send to',
  tls_failed: 'The receiver has a problem with its certificate',
  redirect: 'The receiver sent the message somewhere else, which is not followed',
  http_error: 'The receiver answered with an error',
  permission_lost: 'The client may no longer read this kind of record',
  record_unreachable: 'The client cannot read this record',
  event_gone: 'The event is no longer kept',
  webhook_stopped: 'The webhook was paused, switched off or removed',
};

/** Where an agent's draft has got to. */
export const draftWords = (state: DraftState): { label: string; tone: TagTone } =>
  ({
    waiting: { label: 'Waiting for you', tone: 'warning' as const },
    used: { label: 'Used', tone: 'success' as const },
    discarded: { label: 'Discarded', tone: 'neutral' as const },
  })[state];
