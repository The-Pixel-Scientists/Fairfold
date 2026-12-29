// SPDX-License-Identifier: AGPL-3.0-or-later

import { Checkbox } from '@pixel-scientists/ui';

/** Whether donors are emailed a receipt for what comes in from one place. */
export function ReceiptsBox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Checkbox
        id="receipts"
        label="Email the donor a receipt when their payment is recorded as a gift"
        checked={checked}
        onCheckedChange={onChange}
      />
      <p className="max-w-prose text-sm text-muted">
        Leave it off if they get one from the service or your website already. Nobody gets one for a
        payment more than a month old. The wording is in the Fundraising settings.
      </p>
    </div>
  );
}
