// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId } from 'react';

/** A letter as it prints, one to a sheet of paper. */
export function LetterSheet({
  to,
  subject,
  body,
  last = true,
}: {
  to: string;
  subject: string;
  body: string;
  /** False where another follows, which starts on a sheet of its own. */
  last?: boolean;
}) {
  const headingId = useId();
  return (
    <article
      aria-labelledby={headingId}
      className="flex max-w-prose flex-col gap-4 border-t border-divider pt-6 text-body text-ink print:border-0 print:pt-0"
      style={last ? undefined : { breakAfter: 'page' }}
    >
      <h2 id={headingId} className="text-lg font-semibold">
        {subject}
        <span className="block text-sm font-normal text-muted print:hidden">To {to}</span>
      </h2>
      <p className="whitespace-pre-wrap">{body}</p>
    </article>
  );
}
