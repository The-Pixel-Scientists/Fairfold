// SPDX-License-Identifier: AGPL-3.0-or-later

import { CopyButton } from '@pixel-scientists/ui';

/** A value to copy into another service, with a button that says what it copies and announces "Copied". */
export function CopyValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
      <dt className="text-body font-medium text-ink sm:w-44 sm:shrink-0">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 rounded-sm bg-sunken px-2 py-1 text-sm break-all text-ink">
          {value}
        </code>
        <CopyButton what={label.toLowerCase()} value={value} />
      </dd>
    </div>
  );
}
