// SPDX-License-Identifier: AGPL-3.0-or-later

import { Stats } from '@pixel-scientists/ui';

/** Holds the place of figures still loading, so what is under them does not move when they arrive. */
export function FiguresToCome({ labels }: { labels: readonly string[] }) {
  return (
    <div aria-hidden="true">
      <Stats
        label="Loading figures"
        items={labels.map((label) => ({ label, value: '–', detail: '\u00a0' }))}
      />
    </div>
  );
}
