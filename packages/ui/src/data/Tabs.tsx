// SPDX-License-Identifier: AGPL-3.0-or-later

import { Tabs as Primitive } from 'radix-ui';
import type { ReactNode } from 'react';

import { cx } from '../cx.ts';
import { tabLook, tabRowLook } from './tab-look.ts';

export interface TabItem {
  /** Stable and unique. It names the tab to code, and is not shown. */
  id: string;
  /** A word or two, such as "Reviews". */
  label: ReactNode;
  content: ReactNode;
}

export interface TabsProps {
  /** Names the set of tabs, such as "Application sections". */
  label: string;
  tabs: readonly TabItem[];
  /** The id of the tab open at first. The first tab when left out. */
  defaultTab?: string;
}

/**
 * Panels of one page that you switch between without leaving it. Tab moves
 * into the row of tabs, the arrow keys move along it and open each tab as
 * focus reaches it, and Tab again moves into the open panel. The open tab is
 * underlined and bolder. For a tool's own pages, use SectionTabs instead.
 */
export function Tabs({ label, tabs, defaultTab }: TabsProps) {
  return (
    <Primitive.Root defaultValue={defaultTab ?? tabs[0]?.id}>
      <Primitive.List aria-label={label} className={tabRowLook}>
        {tabs.map((tab) => (
          <Primitive.Trigger
            key={tab.id}
            value={tab.id}
            className={cx(
              tabLook,
              'aria-selected:font-semibold aria-selected:text-ink',
              'aria-selected:after:bg-accent',
            )}
          >
            {tab.label}
          </Primitive.Trigger>
        ))}
      </Primitive.List>
      {tabs.map((tab) => (
        <Primitive.Content key={tab.id} value={tab.id} className="pt-4">
          {tab.content}
        </Primitive.Content>
      ))}
    </Primitive.Root>
  );
}
