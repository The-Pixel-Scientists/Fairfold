// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helpers for the settings screens: an administrator's session and the
// API's usual answers. Not part of the app.

import { openedAtHeader } from '@pixel-scientists/domain/api';
import { defaultTokens } from '@pixel-scientists/domain/platform';
import type { TokenSet } from '@pixel-scientists/domain/platform';
import type { PortalCssSettings } from '@pixel-scientists/domain/platform/settings';
import { screen } from '@testing-library/react';
import { vi } from 'vitest';

import { consoleSession } from '../../testing/api.ts';
import type { Reply } from '../../testing/api.ts';

export const administrator = () => consoleSession({ roles: ['tenant_admin'] });

export const SESSION = 'GET /auth/session';

export const ok = (body: unknown): Reply => ({ status: 200, body });

/** When each request of one method says the copy it changes was last changed (ADR 0089), or null where it does not say. */
export const openedAts = (method: 'PUT' | 'PATCH' | 'POST'): (string | null)[] =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === method)
    .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));

export const theme = (
  change: Partial<{ brandColour: string; preset: string; hasLogo: boolean; tokens: TokenSet }> = {},
) => ({
  brandColour: '#1f4bb8',
  preset: 'standard',
  hasLogo: false,
  ...change,
});

/** The read of the portal's own stylesheet, which the Look page makes as well. */
export const PORTAL_CSS = 'GET /console/settings/portal-css';

export const portalCss = (change: Partial<PortalCssSettings> = {}): PortalCssSettings => ({
  allowed: true,
  live: null,
  draft: null,
  ...change,
});

export const publicTenant = (
  change: Parameters<typeof theme>[0] = {},
  name = 'Northfield Foundation',
) => ({
  name,
  theme: theme(change),
});

/** The standard look with one light colour changed, which still passes every contrast pair. */
export const greenTokens = (): TokenSet => ({
  ...defaultTokens,
  light: { ...defaultTokens.light, colorAccent: '#0b5d3b' },
});

export const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

/** The first bytes of a PNG: the signature and a header for an image of this size. */
export function pngHeader(
  width: number,
  height: number,
  extra: readonly number[] = [],
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(33 + extra.length));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set(extra, 33);
  return bytes;
}

export const file = (bytes: BlobPart, name = 'logo.png', type = 'image/png') =>
  new File([bytes], name, { type });
