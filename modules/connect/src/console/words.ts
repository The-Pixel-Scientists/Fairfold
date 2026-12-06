// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words connect's screens use, in one place (docs/CONTENT-STYLE.md).

import { clientPermissions, permissions } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type { WebhookStatus } from '../contracts/index.ts';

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
