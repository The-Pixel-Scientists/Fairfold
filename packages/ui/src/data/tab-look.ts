// SPDX-License-Identifier: AGPL-3.0-or-later

/** The row that Tabs and SectionTabs lay their tabs along. It wraps where it runs out of room, so that no tab is ever out of sight. */
export const tabRowLook = 'flex flex-wrap gap-x-5 shadow-[inset_0_-1px_0_var(--color-divider)]';

/** One tab, before what marks the open one. */
export const tabLook = [
  'relative flex min-h-control shrink-0 items-center px-1 text-body whitespace-nowrap text-muted',
  'transition-colors duration-(--motion-fast) ease-standard hover:text-ink',
  // The ring sits inside the tab, clear of the row's edge and its neighbours.
  'focus-visible:-outline-offset-2',
  "after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:content-['']",
].join(' ');
