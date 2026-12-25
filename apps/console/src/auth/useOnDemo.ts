// SPDX-License-Identifier: AGPL-3.0-or-later

import { getPublicTenant } from '@pixel-scientists/domain/platform/settings';
import { markDemoTab, useDemoTab } from '@pixel-scientists/ui';
import { useEffect } from 'react';

import { callApi } from '../api.ts';

/**
 * Whether this console is a hosted demo (ADR 0051), for the pages that ask
 * for a password or make an account. The workspace's public look says so, and
 * the tab then remembers. If it can't be read, the page is as it always is.
 */
export function useOnDemo(slug: string): boolean {
  const demo = useDemoTab();
  useEffect(() => {
    if (demo) return;
    callApi(getPublicTenant, { params: { slug } }).then(
      (tenant) => {
        if (tenant.demo === true) markDemoTab();
      },
      () => undefined,
    );
  }, [demo, slug]);
  return demo;
}
