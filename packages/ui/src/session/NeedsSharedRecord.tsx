// SPDX-License-Identifier: AGPL-3.0-or-later

import { AccessAdvice } from './AccessAdvice.tsx';

/**
 * In place of a search of the shared record, for a member whose roles cannot
 * read it. The API answers them with nothing, which would read as nobody by
 * that name being there.
 */
export function NeedsSharedRecord({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-1 text-body text-ink">
      <p className="font-semibold">{label}</p>
      <p className="max-w-prose">
        To choose from the organisations and people on record, you need a role that can view them.
      </p>
      <AccessAdvice />
    </div>
  );
}
