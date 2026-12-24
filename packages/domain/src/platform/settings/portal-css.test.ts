// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { checkRoute } from '../../api/route.ts';
import {
  PORTAL_CSS_MAX_BYTES,
  portalCssRoutes,
  portalParts,
  publicPortalCssRoutes,
  publishPortalCss,
  savePortalCssDraft,
} from './portal-css.ts';

describe("the routes for a funder's own CSS", () => {
  it('need the settings permission, but for the two the portal reads', () => {
    for (const route of Object.values(portalCssRoutes)) {
      expect(checkRoute(route)).toEqual([]);
      expect(route.permission).toBe('platform.settings.manage');
    }
    for (const route of Object.values(publicPortalCssRoutes)) {
      expect([route.method, route.permission]).toEqual(['GET', null]);
    }
  });

  it('take 64 KB counted as bytes, and refuse an empty stylesheet', () => {
    const takes = (css: string) => savePortalCssDraft.body.safeParse({ css }).success;
    expect(takes('p{}')).toBe(true);
    expect(takes('a'.repeat(PORTAL_CSS_MAX_BYTES))).toBe(true);
    expect(takes('a'.repeat(PORTAL_CSS_MAX_BYTES + 1))).toBe(false);
    expect(takes('é'.repeat(PORTAL_CSS_MAX_BYTES / 2 + 1))).toBe(false);
    for (const css of ['', ' \n ', 'p{}\0']) expect(takes(css)).toBe(false);
  });

  it('publish only with the word that the funder answers for accessibility', () => {
    const draft = '11111111-1111-4111-8111-111111111111';
    const takes = (body: unknown) => publishPortalCss.body.safeParse(body).success;
    expect(takes({ draft, accessibility: true })).toBe(true);
    expect(takes({ draft, accessibility: false })).toBe(false);
    expect(takes({ draft })).toBe(false);
    expect(takes({ accessibility: true })).toBe(false);
  });

  it('name each part in words a selector can hold', () => {
    for (const [part, about] of Object.entries(portalParts)) {
      expect(part).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
      expect(about).not.toBe('');
    }
  });
});
