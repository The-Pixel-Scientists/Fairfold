// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words connect's screens use, in one place (docs/CONTENT-STYLE.md).

import {
  dateFormatOf,
  clientChangePermissions,
  clientReadPermissions,
  modules,
  permissions,
  formatDay as writeDay,
  formatNumber,
  momentWords,
} from '@pixel-scientists/domain/platform';
import type { ModuleId } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  AgentConnection,
  DeliveryCode,
  DeliveryState,
  DraftState,
  ProposalBlock,
  ProposalState,
  ToolWork,
  RevokeReason,
  WebhookStatus,
} from '../contracts/index.ts';

/** What a client may read, in the catalogue's own words. */
export const readOptions = clientReadPermissions.map((id) => ({
  value: id,
  label: permissions[id].label,
}));

/**
 * What a client may create and change. The catalogue's words say what the
 * permission lets a member do, which is more: a client never verifies,
 * merges, cancels or removes.
 */
const changeLabels: Readonly<Record<string, string>> = {
  'party.records.manage':
    'Change the details of organisations and people, and who works with an organisation',
  'crm.records.manage':
    'Add organisations and people, and record interactions, relationships and ids from other systems',
  'crm.lists.manage': 'Make lists, and choose who is on them',
  'impact.results.manage': 'Record and correct results, and add learning notes',
  'engage.events.manage': 'Make and change events, and record who was invited and who came',
};

export const changeOptions = clientChangePermissions.map((id) => ({
  value: id,
  label: changeLabels[id] ?? permissions[id].label,
}));

export const permissionWords = (id: string): string =>
  [...readOptions, ...changeOptions].find((option) => option.value === id)?.label ?? id;

export const ceilingOptions = [
  {
    value: 'internal',
    label: 'No personal data',
    hint: 'The client is refused anything that carries names, contact details or other personal data.',
  },
  {
    value: 'personal',
    label: 'Personal data',
    hint: 'The client may read and send personal data where it holds the permission. Changing anything but a list needs this. Special category data never leaves.',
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

const days = dateFormatOf({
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

const times = dateFormatOf({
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

/** What an agent tool does, for the people who switch it on or agree to it. */
export const workWords: Readonly<Record<ToolWork, string>> = {
  reads: 'Reads',
  drafts: 'Drafts for its member',
  proposes: 'Asks for a change',
};

/** Where a proposed change has got to. */
export const proposalWords: Readonly<Record<ProposalState, { label: string; tone: TagTone }>> = {
  waiting: { label: 'Waiting for a decision', tone: 'warning' },
  made: { label: 'Made', tone: 'success' },
  declined: { label: 'Declined', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
  expired: { label: 'Ran out of time', tone: 'neutral' },
};

/** Why a waiting change cannot be made by the person reading it, and what they can do. */
export const blockWords: Readonly<
  Record<Exclude<ProposalBlock, 'settled'>, { title: string; body: string }>
> = {
  no_permission: {
    title: 'Someone else decides on this one',
    body: 'Your role cannot make this change yourself, so you cannot make it here or see what it says.',
  },
  second_person: {
    title: 'A colleague has to decide on this one',
    body: 'Your own agent proposed it, and your organisation asks for a second person. You can still decline it or withdraw it.',
  },
  changed: {
    title: 'The record has changed since this was proposed',
    body: 'The table shows how it stands now. This change can no longer be made as it was proposed: decline it, or change the record yourself.',
  },
  unavailable: {
    title: 'The record can no longer be changed',
    body: 'It has been removed, merged with another or closed since this was proposed. You can decline the change.',
  },
  tool_off: {
    title: 'Agents may not propose this kind of change at the moment',
    body: 'An administrator has switched the tool off. You can decline the change, or wait until it is back on.',
  },
};

/** A moment in the organisation's time, such as "1 April 2026 at 2:05pm". */
export function formatMoment(time: string, timeZone: string): string {
  const { day, time: clock } = momentWords(new Date(time), timeZone, undefined, true);
  return `${day} at ${clock}`;
}

/** `2026-04` as "Apr" or, in full, "April 2026". */
export const formatMonth = (month: string, full = false): string =>
  writeDay(`${month}-01`, full ? { month: 'long', year: 'numeric' } : { month: 'short' });

export const counted = (count: number, one: string, other: string): string =>
  `${formatNumber(count)} ${count === 1 ? one : other}`;

/** A length of time in one unit, such as "3 hours". */
export function formatHours(hours: number): string {
  if (hours < 1) return 'Under an hour';
  if (hours < 48) return counted(Math.round(hours), 'hour', 'hours');
  return counted(Math.round(hours / 24), 'day', 'days');
}

/** How long a change still waits, such as "3 days". */
export function formatTimeLeft(until: string, now: number = Date.now()): string {
  const hours = (Date.parse(until) - now) / 3_600_000;
  if (hours <= 0) return 'None';
  return hours < 24 ? 'Under a day' : counted(Math.round(hours / 24), 'day', 'days');
}

/** How long ago a moment was, in whole days: "Under a day", "12 days". */
export const formatWait = (since: string, now: number = Date.now()): string =>
  formatTimeLeft(new Date(2 * now - Date.parse(since)).toISOString(), now);

/** Each tool's title by its name, saying so where the tool can only ask for a change. */
export const toolTitles = (
  tools: readonly { name: string; title: string; does: ToolWork }[],
): ReadonlyMap<string, string> =>
  new Map(
    tools.map(({ name, title, does }) => [
      name,
      does === 'proposes' ? `Ask for a change: ${title}` : title,
    ]),
  );

/** Where an agent's draft has got to. */
export const draftWords = (state: DraftState): { label: string; tone: TagTone } =>
  ({
    waiting: { label: 'Waiting for you', tone: 'warning' as const },
    used: { label: 'Used', tone: 'success' as const },
    discarded: { label: 'Discarded', tone: 'neutral' as const },
  })[state];
