// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every screen a tool names in its search string has a title here, so that no
// screen opens under the tool's own title.

import { describe, expect, it } from 'vitest';

import { views as insightViews } from '../../../../modules/insight/src/console/paths.ts';
import { views as privacyViews } from '../../../../modules/privacy/src/console/paths.ts';
import { screens } from './screens.ts';

describe('the screens inside a tool', () => {
  it.each([
    ['insight', insightViews],
    ['privacy', privacyViews],
  ] as const)('are all titled for %s', (id, views) => {
    const titles = views.map((view) => screens[id]?.({ view })?.title);
    expect(titles).not.toContain(undefined);
    expect(new Set(titles).size).toBe(views.length);
  });

  it('are told apart by record, and not by a filter', () => {
    const open = (search: Record<string, string>) => screens.insight?.(search)?.key;
    expect(open({ view: 'report', id: '1' })).not.toBe(open({ view: 'report', id: '2' }));
    expect(open({ view: 'reports', q: 'paid' })).toBe(open({ view: 'reports' }));
    expect(open({ view: 'constructor' })).toBeUndefined();
  });
});
